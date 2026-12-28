use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DemoComment {
    pub id: String,
    pub post_id: String,
    pub author: String,
    pub text: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DemoPost {
    pub id: String,
    pub title: String,
    pub author: String,
    pub excerpt: String,
    pub content: String,
    pub likes: u64,
    pub shares: u64,
    pub comments: Vec<DemoComment>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DemoUser {
    pub id: String,
    pub email: String,
    pub name: String,
}

pub(super) struct DemoData {
    pub sessions: HashMap<String, DemoUser>,
    pub posts: Vec<DemoPost>,
}

impl DemoData {
    pub fn new() -> Self {
        Self {
            sessions: HashMap::new(),
            posts: initial_posts(),
        }
    }
}

pub(super) fn initial_posts() -> Vec<DemoPost> {
    vec![
        DemoPost {
            id: "post-101".into(),
            title: "Building Visual API Workflows with React Flow".into(),
            author: "Alice Chen".into(),
            excerpt: "How visual graphs make chaining auth tokens and dynamic IDs effortless.".into(),
            content: "Chaining API requests manually is error-prone. Visual workflows let you wire response fields directly into downstream requests.".into(),
            likes: 12,
            shares: 3,
            comments: vec![DemoComment {
                id: "cmt-1".into(),
                post_id: "post-101".into(),
                author: "Bob".into(),
                text: "Super helpful breakdown!".into(),
                created_at: "2026-12-18T10:00:00.000Z".into(),
            }],
        },
        DemoPost {
            id: "post-102".into(),
            title: "Zero-Overhead Local API Testing in Tauri".into(),
            author: "David Park".into(),
            excerpt: "Why native Rust HTTP proxies eliminate CORS headaches on localhost.".into(),
            content: "Routing localhost traffic through a native Rust reqwest engine avoids browser preflight blocks while staying lightweight.".into(),
            likes: 27,
            shares: 8,
            comments: vec![],
        },
        DemoPost {
            id: "post-103".into(),
            title: "Designing Resilient Postman Test Scripts".into(),
            author: "Maya Lin".into(),
            excerpt: "Automating assertions, random data selection, and collection variables.".into(),
            content: "Generating deterministic pm.test blocks from a visual journey keeps your QA collections in sync with real user flows.".into(),
            likes: 19,
            shares: 5,
            comments: vec![DemoComment {
                id: "cmt-2".into(),
                post_id: "post-103".into(),
                author: "Sam".into(),
                text: "Love the random ID trick!".into(),
                created_at: "2026-12-19T08:30:00.000Z".into(),
            }],
        },
        DemoPost {
            id: "post-104".into(),
            title: "Token Lifecycle & Session Security Checklist".into(),
            author: "Liam Nguyen".into(),
            excerpt: "Always verify that logout properly revokes bearer tokens.".into(),
            content: "End-to-end journeys should validate not only login and authenticated actions, but also token revocation on logout.".into(),
            likes: 34,
            shares: 11,
            comments: vec![],
        },
        DemoPost {
            id: "post-105".into(),
            title: "From Exploratory Requests to Automated Regression Suites".into(),
            author: "Sofia Patel".into(),
            excerpt: "Turn everyday API exploration into repeatable Postman collections.".into(),
            content: "Once your journey passes visually, exporting it directly into a Postman collection makes CI execution a one-liner.".into(),
            likes: 15,
            shares: 4,
            comments: vec![],
        },
    ]
}

static COUNTER: AtomicU64 = AtomicU64::new(1);

pub(super) fn next_id(prefix: &str) -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let seq = COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("{prefix}_{:x}{:04x}", nanos & 0xffff_ffff, seq & 0xffff)
}
