mod routes;
mod state;

#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{oneshot, Mutex};

use routes::route_request;
use state::DemoData;

pub const DEFAULT_DEMO_PORT: u16 = 4010;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DemoServerStatus {
    pub running: bool,
    pub url: Option<String>,
    pub port: Option<u16>,
}

struct RunningHandle {
    port: u16,
    shutdown_tx: oneshot::Sender<()>,
}

pub struct DemoServerManager {
    running: Mutex<Option<RunningHandle>>,
}

impl Default for DemoServerManager {
    fn default() -> Self {
        Self::new()
    }
}

impl DemoServerManager {
    pub fn new() -> Self {
        Self {
            running: Mutex::new(None),
        }
    }

    pub async fn status(&self) -> DemoServerStatus {
        let guard = self.running.lock().await;
        match &*guard {
            Some(handle) => DemoServerStatus {
                running: true,
                url: Some(format!("http://127.0.0.1:{}", handle.port)),
                port: Some(handle.port),
            },
            None => DemoServerStatus {
                running: false,
                url: None,
                port: None,
            },
        }
    }

    pub async fn start(&self, requested_port: Option<u16>) -> Result<DemoServerStatus, String> {
        let mut guard = self.running.lock().await;
        if let Some(handle) = &*guard {
            return Ok(DemoServerStatus {
                running: true,
                url: Some(format!("http://127.0.0.1:{}", handle.port)),
                port: Some(handle.port),
            });
        }

        let port = requested_port.unwrap_or(DEFAULT_DEMO_PORT);
        let listener = TcpListener::bind(("127.0.0.1", port))
            .await
            .map_err(|e| {
                format!("Failed to start embedded Demo Backend on 127.0.0.1:{port}: {e}")
            })?;
        let actual_port = listener
            .local_addr()
            .map_err(|e| format!("Failed to inspect demo server address: {e}"))?
            .port();

        let (shutdown_tx, mut shutdown_rx) = oneshot::channel::<()>();
        let data = Arc::new(Mutex::new(DemoData::new()));

        tokio::spawn(async move {
            tracing::info!(port = actual_port, "Embedded Social Feed Demo Backend started");
            loop {
                tokio::select! {
                    _ = &mut shutdown_rx => {
                        tracing::info!(port = actual_port, "Embedded Social Feed Demo Backend stopped");
                        break;
                    }
                    accept_res = listener.accept() => {
                        match accept_res {
                            Ok((stream, _)) => {
                                let shared = Arc::clone(&data);
                                tokio::spawn(async move {
                                    let _ = handle_connection(stream, shared, actual_port).await;
                                });
                            }
                            Err(err) => {
                                tracing::warn!(error = %err, "Demo server accept error");
                            }
                        }
                    }
                }
            }
        });

        *guard = Some(RunningHandle {
            port: actual_port,
            shutdown_tx,
        });

        Ok(DemoServerStatus {
            running: true,
            url: Some(format!("http://127.0.0.1:{actual_port}")),
            port: Some(actual_port),
        })
    }

    pub async fn stop(&self) -> DemoServerStatus {
        let mut guard = self.running.lock().await;
        if let Some(handle) = guard.take() {
            let _ = handle.shutdown_tx.send(());
        }
        DemoServerStatus {
            running: false,
            url: None,
            port: None,
        }
    }
}

async fn handle_connection(
    mut stream: TcpStream,
    data: Arc<Mutex<DemoData>>,
    port: u16,
) -> std::io::Result<()> {
    let mut buf = Vec::with_capacity(4096);
    let mut temp = [0u8; 2048];

    // Read until headers complete
    let header_end = loop {
        let n = stream.read(&mut temp).await?;
        if n == 0 {
            return Ok(());
        }
        buf.extend_from_slice(&temp[..n]);
        if let Some(pos) = find_header_end(&buf) {
            break pos;
        }
        if buf.len() > 65_536 {
            return Ok(());
        }
    };

    let header_text = String::from_utf8_lossy(&buf[..header_end]).to_string();
    let mut lines = header_text.split("\r\n");
    let req_line = lines.next().unwrap_or("");
    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("GET").to_ascii_uppercase();
    let raw_target = parts.next().unwrap_or("/");
    let pathname = raw_target
        .split('?')
        .next()
        .unwrap_or("/")
        .trim_end_matches('/');
    let pathname = if pathname.is_empty() { "/" } else { pathname };

    let mut headers: HashMap<String, String> = HashMap::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    let content_length = headers
        .get("content-length")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(0);

    let body_start = header_end + 4;
    while buf.len() < body_start + content_length {
        let n = stream.read(&mut temp).await?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&temp[..n]);
        if buf.len() > 1_048_576 {
            break;
        }
    }

    let body_bytes = if body_start <= buf.len() {
        &buf[body_start..buf.len().min(body_start + content_length)]
    } else {
        &[]
    };

    if method == "OPTIONS" {
        let resp = "HTTP/1.1 204 No Content\r\n\
            Access-Control-Allow-Origin: *\r\n\
            Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS\r\n\
            Access-Control-Allow-Headers: Content-Type, Authorization, X-Requested-With\r\n\
            Content-Length: 0\r\n\
            Connection: close\r\n\r\n";
        stream.write_all(resp.as_bytes()).await?;
        return Ok(());
    }

    let (status, status_text, payload) =
        route_request(&method, pathname, &headers, body_bytes, &data, port).await;
    let body_json = serde_json::to_string_pretty(&payload).unwrap_or_else(|_| "{}".to_string());
    let response = format!(
        "HTTP/1.1 {status} {status_text}\r\n\
         Content-Type: application/json; charset=utf-8\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS\r\n\
         Access-Control-Allow-Headers: Content-Type, Authorization, X-Requested-With\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n\r\n{}",
        body_json.len(),
        body_json
    );
    stream.write_all(response.as_bytes()).await?;
    Ok(())
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}
