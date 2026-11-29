//! Media validation and audio normalization helpers.
//!
//! No audio bytes cross the WebView bridge: commands accept and return file paths only.
//! The normalization contract is **16 kHz, mono, PCM16 WAV** (`pcm_s16le`), which is what
//! Whisper expects. FFmpeg/ffprobe are bundled as Tauri sidecars; env overrides and PATH
//! remain available for development. If none is found we return explicit
//! `*_NOT_CONFIGURED` errors rather than pretending extraction worked.

use std::path::{Path, PathBuf};
use std::process::Command;

use tauri::AppHandle;
use tauri_plugin_shell::ShellExt;

use crate::error::{code, AppError, Result};
use crate::types::{ExtractionResult, MediaProbe};

const SUPPORTED_EXTENSIONS: [&str; 12] = [
    "mp4", "mov", "mkv", "webm", "avi", "m4v", "mp3", "wav", "m4a", "aac", "flac", "ogg",
];

/// Fail fast on missing/unsupported files before spawning any native work.
pub fn validate_media_path(path: &str) -> Result<PathBuf> {
    if path.trim().is_empty() {
        return Err(AppError::new(
            code::INVALID_INPUT,
            "Media path is empty. Pick a local media file first.",
        ));
    }
    let path = PathBuf::from(path);
    if !path.exists() {
        return Err(AppError::new(
            code::INVALID_INPUT,
            "Media file does not exist on this device.",
        ));
    }
    if !path.is_file() {
        return Err(AppError::new(
            code::INVALID_INPUT,
            "Media path is not a file.",
        ));
    }
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !SUPPORTED_EXTENSIONS.contains(&extension.as_str()) {
        return Err(AppError::new(
            code::INVALID_INPUT,
            format!("Unsupported media extension '.{extension}'."),
        ));
    }
    let metadata = std::fs::metadata(&path)
        .map_err(|error| AppError::caused_by(code::INVALID_INPUT, "Cannot read media file", error))?;
    if metadata.len() == 0 {
        return Err(AppError::new(
            code::INVALID_INPUT,
            "Media file is empty.",
        ));
    }
    Ok(path)
}

/// Resolve a sidecar from an env override, the Tauri-bundled binary, or PATH.
/// CI can set `TRANSCRIPTOR_FFMPEG` / `TRANSCRIPTOR_FFPROBE` to pinned binaries.
fn resolve_sidecar(name: &str, app: &AppHandle) -> Option<PathBuf> {
    let env_key = match name {
        "ffmpeg" => "TRANSCRIPTOR_FFMPEG",
        "ffprobe" => "TRANSCRIPTOR_FFPROBE",
        _ => return None,
    };
    if let Some(override_path) = std::env::var_os(env_key) {
        let candidate = PathBuf::from(override_path);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    if let Ok(sidecar) = app.shell().sidecar(name) {
        let command: Command = sidecar.into();
        let candidate = PathBuf::from(command.get_program());
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    let executable = if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    };
    let path_var = std::env::var_os("PATH").unwrap_or_default();
    for directory in std::env::split_paths(&path_var) {
        let candidate = directory.join(&executable);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn file_name_of(path: &Path) -> String {
    path.file_name()
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn basic_probe(path: &Path, note: Option<String>) -> Result<MediaProbe> {
    let metadata = std::fs::metadata(path)
        .map_err(|error| AppError::caused_by(code::INVALID_INPUT, "Cannot stat media file", error))?;
    Ok(MediaProbe {
        path: path.to_string_lossy().into_owned(),
        name: file_name_of(path),
        size_bytes: metadata.len(),
        duration_ms: None,
        container: path
            .extension()
            .and_then(|value| value.to_str())
            .map(|value| value.to_ascii_lowercase()),
        note,
    })
}

/// Full probe used by the standalone command. Requires an ffprobe sidecar.
pub fn probe(path: &str, app: &AppHandle) -> Result<MediaProbe> {
    let path = validate_media_path(path)?;
    let ffprobe = resolve_sidecar("ffprobe", app).ok_or_else(|| {
        AppError::new(
            code::PROBE_NOT_CONFIGURED,
            "ffprobe is not configured. Set TRANSCRIPTOR_FFPROBE or add ffprobe to PATH to read media duration.",
        )
    })?;

    let output = Command::new(ffprobe)
        .args([
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
        ])
        .arg(&path)
        .output()
        .map_err(|error| AppError::caused_by(code::PROBE_FAILED, "ffprobe could not be started", error))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(AppError::caused_by(
            code::PROBE_FAILED,
            "ffprobe failed for this media file",
            stderr.trim().chars().take(400).collect::<String>(),
        ));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let duration_ms = stdout
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|seconds| seconds.is_finite() && *seconds >= 0.0)
        .map(|seconds| (seconds * 1000.0) as u64);

    let mut result = basic_probe(&path, None)?;
    result.duration_ms = duration_ms;
    if duration_ms.is_none() {
        result.note = Some("ffprobe returned no usable duration".to_string());
    }
    Ok(result)
}

/// Pipeline probe: validates the file, uses ffprobe when available, and otherwise
/// continues with path-only metadata (the missing duration is reported to the UI).
pub fn probe_for_pipeline(path: &str, app: &AppHandle) -> Result<MediaProbe> {
    let validated = validate_media_path(path)?;
    if resolve_sidecar("ffprobe", app).is_some() {
        probe(path, app)
    } else {
        basic_probe(
            &validated,
            Some("ffprobe is not configured; duration is unavailable".to_string()),
        )
    }
}

/// Write a normalized WAV into a caller-owned working directory. The local engine
/// splits this file into overlapping windows after extraction.
pub fn extract_audio(
    media_path: &str,
    work_dir: &Path,
    app: &AppHandle,
) -> Result<ExtractionResult> {
    let input = validate_media_path(media_path)?;
    let ffmpeg = resolve_sidecar("ffmpeg", app).ok_or_else(|| {
        AppError::new(
            code::EXTRACTOR_NOT_CONFIGURED,
            "ffmpeg is not configured. Set TRANSCRIPTOR_FFMPEG or add ffmpeg to PATH to extract audio.",
        )
    })?;

    std::fs::create_dir_all(work_dir).map_err(|error| {
        AppError::caused_by(code::EXTRACTION_FAILED, "Cannot create audio working directory", error)
    })?;
    let wav_path = work_dir.join("normalized.wav");

    let output = Command::new(ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-y", "-i"])
        .arg(&input)
        .args([
            "-vn",
            "-ac",
            "1",
            "-ar",
            "16000",
            "-c:a",
            "pcm_s16le",
            "-f",
            "wav",
        ])
        .arg(&wav_path)
        .output()
        .map_err(|error| {
            AppError::caused_by(code::EXTRACTION_FAILED, "ffmpeg could not be started", error)
        })?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(AppError::caused_by(
            code::EXTRACTION_FAILED,
            "ffmpeg failed to extract audio",
            stderr.trim().chars().take(400).collect::<String>(),
        ));
    }
    if !wav_path.is_file() {
        return Err(AppError::new(
            code::EXTRACTION_FAILED,
            "ffmpeg reported success but produced no WAV file.",
        ));
    }

    Ok(ExtractionResult {
        wav_path: wav_path.to_string_lossy().into_owned(),
        sample_rate_hz: 16_000,
        channels: 1,
        sample_format: "pcm_s16le".to_string(),
    })
}
