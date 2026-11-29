//! Tauri v2 IPC commands. Arguments use snake_case in Rust; the WebView calls them with
//! camelCase keys (`jobId`, `targetPath`, ...), which Tauri maps automatically.
//!
//! Only paths and small JSON payloads cross the bridge — never raw audio or video bytes.

use std::path::PathBuf;

use tauri::{AppHandle, State};

use crate::error::{code, AppError, Result};
use crate::format as exporter;
use crate::types::{
    ExportFormat, ExportPayload, ExtractionResult, JobSnapshot, MediaProbe, ModelInfo, Transcript,
    TranscriptionRequest,
};
use crate::{audio, jobs, models, AppState};

#[tauri::command]
pub fn list_models(app: AppHandle) -> Result<Vec<ModelInfo>> {
    models::list_installed(&app)
}

#[tauri::command]
pub async fn download_model(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<()> {
    models::download(&app, &state, &id).await
}

#[tauri::command]
pub fn delete_model(app: AppHandle, id: String) -> Result<()> {
    models::delete(&app, &id)
}

#[tauri::command]
pub fn probe_media(app: AppHandle, path: String) -> Result<MediaProbe> {
    audio::probe(&path, &app)
}

/// Diagnostic extraction. Requires a caller-owned target directory so temporary files
/// never outlive their owner; managed jobs use their own guarded working directory.
#[tauri::command]
pub fn extract_audio(
    app: AppHandle,
    path: String,
    target_dir: Option<String>,
) -> Result<ExtractionResult> {
    let target = target_dir
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| {
            AppError::new(
                code::INVALID_INPUT,
                "Provide targetDir for standalone extraction; jobs manage their own temp directory.",
            )
        })?;
    audio::extract_audio(&path, &PathBuf::from(target), &app)
}

#[tauri::command]
pub fn start_job(
    app: AppHandle,
    state: State<'_, AppState>,
    req: TranscriptionRequest,
    job_id: Option<String>,
) -> Result<String> {
    jobs::start_job(&app, &state.jobs, req, job_id)
}

#[tauri::command]
pub fn cancel_job(app: AppHandle, state: State<'_, AppState>, job_id: String) -> Result<()> {
    jobs::cancel(&app, &state.jobs, &job_id)
}

#[tauri::command]
pub fn get_job(state: State<'_, AppState>, job_id: String) -> Option<JobSnapshot> {
    state.jobs.snapshot(&job_id)
}

#[tauri::command]
pub fn get_transcript(state: State<'_, AppState>, job_id: String) -> Option<Transcript> {
    state.jobs.transcript(&job_id)
}

/// Return the formatted content, and optionally write it to a user-chosen path.
/// `saveExport()` in the WebView picks the path with the native dialog first.
#[tauri::command]
pub fn export_transcript(
    app: AppHandle,
    state: State<'_, AppState>,
    job_id: String,
    format: ExportFormat,
    target_path: Option<String>,
) -> Result<ExportPayload> {
    let transcript = state.jobs.transcript(&job_id).ok_or_else(|| {
        AppError::new(
            code::TRANSCRIPT_NOT_READY,
            "This job has no finished transcript to export.",
        )
    })?;
    let content = exporter::format_transcript(&transcript, format)?;
    let suggested_name = exporter::suggested_name(&transcript, format);

    let saved_path = match target_path {
        Some(raw) if !raw.trim().is_empty() => {
            jobs::emit_export_progress(&app, &state.jobs, &job_id, 25, "Writing export")?;
            let path = PathBuf::from(raw.trim());
            if let Some(parent) = path.parent() {
                if !parent.as_os_str().is_empty() {
                    std::fs::create_dir_all(parent).map_err(|error| {
                        AppError::caused_by(
                            code::EXPORT_WRITE_FAILED,
                            "Cannot create the export directory",
                            error,
                        )
                    })?;
                }
            }
            std::fs::write(&path, content.as_bytes()).map_err(|error| {
                AppError::caused_by(code::EXPORT_WRITE_FAILED, "Cannot write the export file", error)
            })?;
            jobs::emit_export_progress(&app, &state.jobs, &job_id, 100, "Export saved")?;
            Some(path.to_string_lossy().into_owned())
        }
        Some(_) => {
            return Err(AppError::new(
                code::INVALID_INPUT,
                "Export target path is empty.",
            ))
        }
        None => None,
    };

    jobs::emit_export_finished(&app, &state.jobs, &job_id)?;
    Ok(ExportPayload {
        format,
        content,
        suggested_name,
        saved_path,
    })
}
