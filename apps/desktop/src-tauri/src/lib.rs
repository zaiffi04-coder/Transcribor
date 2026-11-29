//! Transcriptor desktop adapter (Tauri v2).
//!
//! Module layout:
//! - `commands`  - IPC surface used by the React provider
//! - `models`    - app-private model catalog, download/verify/delete
//! - `jobs`      - registry, phases, cancellation, temp cleanup, events
//! - `engine`    - pinned local whisper.cpp inference, chunking, cancellation
//! - `audio`     - path validation, bundled ffmpeg/ffprobe sidecars, WAV normalization
//! - `format`    - TXT/SRT/VTT/JSON exporters (no local paths in output)
//! - `types`     - mirrors of the shared TypeScript domain types
//! - `events`    - event names and payloads
//! - `error`     - stable error codes for the WebView

mod audio;
mod commands;
mod engine;
mod error;
mod events;
mod format;
mod jobs;
mod models;
mod types;

use std::collections::HashSet;
use std::sync::{Arc, Mutex};

use commands::*;
use jobs::JobRegistry;

pub struct AppState {
    pub jobs: Arc<JobRegistry>,
    /// Guards against two simultaneous downloads of the same model id.
    pub downloading: Arc<Mutex<HashSet<String>>>,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .manage(AppState {
            jobs: Arc::new(JobRegistry::new()),
            downloading: Arc::new(Mutex::new(HashSet::new())),
        })
        .invoke_handler(tauri::generate_handler![
            list_models,
            download_model,
            delete_model,
            probe_media,
            extract_audio,
            start_job,
            cancel_job,
            export_transcript,
            get_job,
            get_transcript,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Transcriptor");
}
