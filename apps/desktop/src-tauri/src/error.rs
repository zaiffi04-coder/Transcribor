//! Typed errors shared by every native command.
//!
//! `AppError` serializes to `{ code, message }` so the WebView can branch on a stable
//! code instead of parsing human-readable text. Nothing here is silently swallowed:
//! every command and worker phase either succeeds or returns one of these codes.

use serde::ser::SerializeStruct;
use serde::{Serialize, Serializer};

pub type Result<T> = std::result::Result<T, AppError>;

pub mod code {
    pub const INVALID_INPUT: &str = "INVALID_INPUT";
    pub const INTERNAL: &str = "INTERNAL";
    pub const APP_DATA_UNAVAILABLE: &str = "APP_DATA_UNAVAILABLE";
    pub const EVENT_EMIT_FAILED: &str = "EVENT_EMIT_FAILED";

    pub const MODEL_NOT_FOUND: &str = "MODEL_NOT_FOUND";
    pub const MODEL_NOT_INSTALLED: &str = "MODEL_NOT_INSTALLED";
    pub const MODEL_ID_INVALID: &str = "MODEL_ID_INVALID";
    pub const MODEL_METADATA_INVALID: &str = "MODEL_METADATA_INVALID";
    pub const MODEL_CHECKSUM_MISSING: &str = "MODEL_CHECKSUM_MISSING";
    pub const MODEL_CHECKSUM_MISMATCH: &str = "MODEL_CHECKSUM_MISMATCH";
    pub const MODEL_DOWNLOAD_IN_PROGRESS: &str = "MODEL_DOWNLOAD_IN_PROGRESS";
    pub const MODEL_DOWNLOAD_FAILED: &str = "MODEL_DOWNLOAD_FAILED";
    pub const MODEL_IO: &str = "MODEL_IO";

    pub const PROBE_NOT_CONFIGURED: &str = "PROBE_NOT_CONFIGURED";
    pub const PROBE_FAILED: &str = "PROBE_FAILED";
    pub const EXTRACTOR_NOT_CONFIGURED: &str = "EXTRACTOR_NOT_CONFIGURED";
    pub const EXTRACTION_FAILED: &str = "EXTRACTION_FAILED";

    pub const ENGINE_NOT_CONFIGURED: &str = "ENGINE_NOT_CONFIGURED";
    pub const INFERENCE_FAILED: &str = "INFERENCE_FAILED";
    pub const JOB_NOT_FOUND: &str = "JOB_NOT_FOUND";
    pub const JOB_CANCELLED: &str = "JOB_CANCELLED";
    pub const TRANSCRIPT_NOT_READY: &str = "TRANSCRIPT_NOT_READY";
    pub const EXPORT_WRITE_FAILED: &str = "EXPORT_WRITE_FAILED";
}

#[derive(Debug, thiserror::Error)]
#[error("[{code}] {message}")]
pub struct AppError {
    pub code: &'static str,
    pub message: String,
}

impl AppError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    /// Include the underlying cause text (never a secret/key) in the user-visible message.
    pub fn caused_by(
        code: &'static str,
        message: impl Into<String>,
        cause: impl std::fmt::Display,
    ) -> Self {
        Self::new(code, format!("{}: {}", message.into(), cause))
    }
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        let mut state = serializer.serialize_struct("AppError", 2)?;
        state.serialize_field("code", self.code)?;
        state.serialize_field("message", &self.message)?;
        state.end()
    }
}
