//! Native event names and payloads.
//!
//! These are emitted with `AppHandle::emit` (Tauri v2 `Emitter` trait) and mapped
//! one-to-one onto the shared `JobEvent` union in the WebView.

use serde::Serialize;

use crate::types::{JobStatus, ProgressPhase, Segment, Transcript};

pub const JOB_EVENT: &str = "transcriptor://job-event";
pub const MODEL_EVENT: &str = "transcriptor://model-event";

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum JobEvent {
    Status {
        #[serde(rename = "jobId")]
        job_id: String,
        status: JobStatus,
        #[serde(skip_serializing_if = "Option::is_none")]
        detail: Option<String>,
    },
    Progress {
        #[serde(rename = "jobId")]
        job_id: String,
        phase: ProgressPhase,
        percent: u8,
        #[serde(skip_serializing_if = "Option::is_none")]
        detail: Option<String>,
        #[serde(rename = "chunkIndex", skip_serializing_if = "Option::is_none")]
        chunk_index: Option<usize>,
        #[serde(rename = "chunkTotal", skip_serializing_if = "Option::is_none")]
        chunk_total: Option<usize>,
        #[serde(rename = "etaMs", skip_serializing_if = "Option::is_none")]
        eta_ms: Option<u64>,
    },
    Partial {
        #[serde(rename = "jobId")]
        job_id: String,
        segments: Vec<Segment>,
    },
    Result {
        #[serde(rename = "jobId")]
        job_id: String,
        transcript: Transcript,
    },
    Error {
        #[serde(rename = "jobId")]
        job_id: String,
        message: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        code: Option<&'static str>,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum ModelEvent {
    Progress {
        #[serde(rename = "modelId")]
        model_id: String,
        percent: u8,
        #[serde(skip_serializing_if = "Option::is_none")]
        detail: Option<String>,
    },
    Done {
        #[serde(rename = "modelId")]
        model_id: String,
    },
    Error {
        #[serde(rename = "modelId")]
        model_id: String,
        code: &'static str,
        message: String,
    },
}
