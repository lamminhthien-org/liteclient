use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use reqwest::Client;

use crate::proxy::types::{ProxyError, ProxyResponse};

use super::validation::{map_reqwest_error, ValidatedRequest};

pub(super) async fn execute_validated(
    client: &Client,
    validated: ValidatedRequest,
    started: Instant,
) -> Result<ProxyResponse, ProxyError> {
    let mut builder = client
        .request(validated.method, validated.parsed_url)
        .headers(validated.header_map)
        .timeout(Duration::from_millis(validated.timeout_ms));

    if let Some(body) = validated.body_bytes {
        builder = builder.body(body);
    }

    let response = builder
        .send()
        .await
        .map_err(|err| map_reqwest_error(err, validated.timeout_ms))?;

    let status = response.status();
    let status_code = status.as_u16();
    let status_text = status.canonical_reason().unwrap_or("").to_string();
    let final_url = response.url().to_string();

    let mut headers = Vec::with_capacity(response.headers().len());
    for (name, value) in response.headers().iter() {
        let value_str = value
            .to_str()
            .map(|s| s.to_string())
            .unwrap_or_else(|_| String::from_utf8_lossy(value.as_bytes()).into_owned());
        headers.push((name.as_str().to_string(), value_str));
    }

    let resp_bytes = response
        .bytes()
        .await
        .map_err(|err| map_reqwest_error(err, validated.timeout_ms))?;

    let duration_ms = started.elapsed().as_millis() as u64;
    let body_base64 = BASE64_STANDARD.encode(&resp_bytes);

    Ok(ProxyResponse {
        status: status_code,
        status_text,
        url: final_url,
        headers,
        body_base64,
        duration_ms,
    })
}
