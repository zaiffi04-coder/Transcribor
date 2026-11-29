//! Whisper engine boundary.
//!
//! This adapter deliberately does **not** claim inference works. `UnconfiguredEngine`
//! always returns `ENGINE_NOT_CONFIGURED`, so the UI gets an explicit, actionable error
//! instead of fabricated segments.
//!
//! Integration point (TODO): pin `whisper-rs`/`whisper.cpp` as a dependency, build a
//! context from the installed `.gguf` model path, and run each `ChunkRequest` on a
//! blocking worker thread (`tokio::task::spawn_blocking`) with 16 kHz mono PCM16 input.

use std::path::PathBuf;
use std::sync::Arc;

use crate::error::{code, AppError, Result};
use crate::types::Segment;

#[derive(Debug, Clone)]
pub struct ChunkRequest {
    /// Normalized 16 kHz mono PCM16 WAV file (never raw bytes over the bridge).
    pub wav_path: PathBuf,
    /// Installed `.gguf` model file in the app-private models directory.
    pub model_path: PathBuf,
    /// `auto` or a language code; the eventual engine decides how to interpret it.
    pub language: Option<String>,
    pub chunk_index: usize,
}

pub trait WhisperEngine: Send + Sync {
    fn name(&self) -> &'static str;
    fn transcribe_chunk(&self, request: &ChunkRequest) -> Result<Vec<Segment>>;
}

pub struct UnconfiguredEngine;

impl WhisperEngine for UnconfiguredEngine {
    fn name(&self) -> &'static str {
        "unconfigured"
    }

    fn transcribe_chunk(&self, _request: &ChunkRequest) -> Result<Vec<Segment>> {
        Err(AppError::new(
            code::ENGINE_NOT_CONFIGURED,
            "No local Whisper engine is configured. Pin a reviewed whisper.cpp/whisper-rs build and an installed model before transcribing.",
        ))
    }
}

/// Swap this factory for a configured implementation once the native engine is pinned.
pub fn engine() -> Arc<dyn WhisperEngine> {
    Arc::new(UnconfiguredEngine)
}
