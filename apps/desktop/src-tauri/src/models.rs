//! App-private Whisper model catalog and model manager.
//!
//! Models live in `<app data>/models/` as `<id>.bin` plus `<id>.json` metadata.
//! Download sources, sizes and SHA-256 digests are pinned in `CATALOG` to the
//! `ggerganov/whisper.cpp` revision `5359861c739e955e79d9a303bcbc70fb988958b1`.
//! Unverified bytes are never installed.

use std::collections::{BTreeMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};

use futures_util::StreamExt;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncWriteExt;

use crate::error::{code, AppError, Result};
use crate::events::{ModelEvent, MODEL_EVENT};
use crate::types::{ModelInfo, Recommended};
use crate::AppState;

struct CatalogEntry {
    id: &'static str,
    name: &'static str,
    size_bytes: u64,
    source: &'static str,
    /// Pinned SHA-256 from the trusted upstream LFS object.
    sha256: &'static str,
    quantization: &'static str,
    recommended: Recommended,
    description: &'static str,
}

const CATALOG: [CatalogEntry; 3] = [
    CatalogEntry {
        id: "tiny.en-q5_1",
        name: "Whisper Tiny (EN)",
        size_bytes: 32_166_155,
        source: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-tiny.en-q5_1.bin?download=true",
        sha256: "c77c5766f1cef09b6b7d47f21b546cbddd4157886b3b5d6d4f709e91e66c7c2b",
        quantization: "q5_1",
        recommended: Recommended::Mobile,
        description: "Fastest English-only model; best for low-power devices.",
    },
    CatalogEntry {
        id: "base-q5_1",
        name: "Whisper Base",
        size_bytes: 59_707_625,
        source: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base-q5_1.bin?download=true",
        sha256: "422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898",
        quantization: "q5_1",
        recommended: Recommended::Both,
        description: "Balanced size/accuracy default for desktop and mobile.",
    },
    CatalogEntry {
        id: "small-q5_1",
        name: "Whisper Small",
        size_bytes: 190_085_487,
        source: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small-q5_1.bin?download=true",
        sha256: "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb",
        quantization: "q5_1",
        recommended: Recommended::Desktop,
        description: "Higher accuracy; noticeably slower on CPU.",
    },
];

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModelMetadata {
    id: String,
    name: String,
    source: String,
    size_bytes: u64,
    sha256: Option<String>,
    installed_at: String,
    recommended: Option<Recommended>,
    quantization: Option<String>,
    description: Option<String>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn catalog_entry(id: &str) -> Result<&'static CatalogEntry> {
    CATALOG
        .iter()
        .find(|entry| entry.id == id)
        .ok_or_else(|| AppError::new(code::MODEL_NOT_FOUND, format!("Unknown model id '{id}'.")))
}

/// Model ids become file names, so reject traversal and unexpected characters.
pub fn validate_model_id(id: &str) -> Result<()> {
    let valid = !id.is_empty()
        && id.len() <= 96
        && !id.contains("..")
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-');
    if valid {
        Ok(())
    } else {
        Err(AppError::new(
            code::MODEL_ID_INVALID,
            "Model id contains unsupported characters.",
        ))
    }
}

fn models_dir(app: &AppHandle) -> Result<PathBuf> {
    let base = app.path().app_data_dir().map_err(|error| {
        AppError::caused_by(code::APP_DATA_UNAVAILABLE, "Cannot resolve app data directory", error)
    })?;
    Ok(base.join("models"))
}

pub fn installed_model_path(app: &AppHandle, id: &str) -> Result<PathBuf> {
    validate_model_id(id)?;
    let path = models_dir(app)?.join(format!("{id}.bin"));
    if !path.is_file() {
        return Err(AppError::new(
            code::MODEL_NOT_INSTALLED,
            format!("Model '{id}' is not installed. Install it before starting a job."),
        ));
    }
    Ok(path)
}

fn catalog_info(entry: &CatalogEntry, installed: bool, size_bytes: Option<u64>) -> ModelInfo {
    ModelInfo {
        id: entry.id.to_string(),
        name: entry.name.to_string(),
        size_bytes: size_bytes.or(Some(entry.size_bytes)),
        installed,
        recommended: Some(entry.recommended),
        quantization: Some(entry.quantization.to_string()),
        description: Some(entry.description.to_string()),
    }
}

/// Catalog entries plus any installed metadata files, keyed by id for a stable list.
pub fn list_installed(app: &AppHandle) -> Result<Vec<ModelInfo>> {
    let directory = models_dir(app)?;
    let mut by_id: BTreeMap<String, ModelInfo> = CATALOG
        .iter()
        .map(|entry| (entry.id.to_string(), catalog_info(entry, false, None)))
        .collect();

    if !directory.exists() {
        return Ok(by_id.into_values().collect());
    }
    let entries = std::fs::read_dir(&directory).map_err(|error| {
        AppError::caused_by(code::MODEL_IO, "Cannot read the models directory", error)
    })?;
    for entry in entries {
        let entry = entry.map_err(|error| {
            AppError::caused_by(code::MODEL_IO, "Cannot read a model directory entry", error)
        })?;
        let path = entry.path();
        if path.extension().and_then(|value| value.to_str()) != Some("json") {
            continue;
        }
        let id = path
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or_default()
            .to_string();
        if validate_model_id(&id).is_err() {
            continue; // stray file in the app-private directory, not a model
        }
        let raw = std::fs::read_to_string(&path).map_err(|error| {
            AppError::caused_by(code::MODEL_METADATA_INVALID, "Cannot read model metadata", error)
        })?;
        let metadata: ModelMetadata = serde_json::from_str(&raw).map_err(|error| {
            AppError::caused_by(
                code::MODEL_METADATA_INVALID,
                format!("Model metadata is invalid for '{id}'"),
                error,
            )
        })?;
        let binary = directory.join(format!("{id}.bin"));
        let installed = binary.is_file();
        let actual_size = std::fs::metadata(&binary).ok().map(|value| value.len());
        let info = match CATALOG.iter().find(|item| item.id == id) {
            Some(item) => catalog_info(item, installed, actual_size.or(Some(metadata.size_bytes))),
            None => ModelInfo {
                id: metadata.id,
                name: metadata.name,
                size_bytes: actual_size.or(Some(metadata.size_bytes)),
                installed,
                recommended: metadata.recommended,
                quantization: metadata.quantization,
                description: metadata.description,
            },
        };
        by_id.insert(id, info);
    }

    // Also recognize a manually supplied `.bin` without metadata. Downloads are pinned,
    // but power users may copy a verified model into the app-private directory themselves.
    let entries = std::fs::read_dir(&directory).map_err(|error| {
        AppError::caused_by(code::MODEL_IO, "Cannot read the models directory", error)
    })?;
    for entry in entries {
        let entry = entry.map_err(|error| {
            AppError::caused_by(code::MODEL_IO, "Cannot read a model directory entry", error)
        })?;
        let path = entry.path();
        if path.extension().and_then(|value| value.to_str()) != Some("bin") || !path.is_file() {
            continue;
        }
        let id = path
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or_default()
            .to_string();
        if validate_model_id(&id).is_err() {
            continue;
        }
        let size = std::fs::metadata(&path).ok().map(|value| value.len());
        match by_id.get_mut(&id) {
            Some(info) => {
                info.installed = true;
                if let Some(size) = size {
                    info.size_bytes = Some(size);
                }
            }
            None => {
                by_id.insert(
                    id.clone(),
                    ModelInfo {
                        id,
                        name: path
                            .file_name()
                            .map(|value| value.to_string_lossy().into_owned())
                            .unwrap_or_else(|| "Unnamed model".to_string()),
                        size_bytes: size,
                        installed: true,
                        recommended: None,
                        quantization: None,
                        description: None,
                    },
                );
            }
        }
    }
    Ok(by_id.into_values().collect())
}

struct DownloadGuard {
    active: Arc<Mutex<HashSet<String>>>,
    id: String,
}

impl Drop for DownloadGuard {
    fn drop(&mut self) {
        lock(&self.active).remove(&self.id);
    }
}

/// Removes a partial model file on every failure path; dropping after a successful
/// rename is harmless because the `.part` path no longer exists.
struct PartialModelGuard {
    path: PathBuf,
}

impl Drop for PartialModelGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

fn emit_model_event(app: &AppHandle, event: ModelEvent) -> Result<()> {
    app.emit(MODEL_EVENT, event).map_err(|error| {
        AppError::caused_by(code::EVENT_EMIT_FAILED, "Cannot emit model progress event", error)
    })
}

/// Stream a model to a `.part` file, verify SHA-256, then atomically publish it.
/// Failures are both returned to the invoking command and broadcast as model events.
pub async fn download(app: &AppHandle, state: &AppState, id: &str) -> Result<()> {
    match download_inner(app, state, id).await {
        Ok(()) => Ok(()),
        Err(error) => {
            if let Err(emit_error) = emit_model_event(
                app,
                ModelEvent::Error {
                    model_id: id.to_string(),
                    code: error.code,
                    message: error.message.clone(),
                },
            ) {
                eprintln!("transcriptor: cannot emit model error event: {emit_error}");
            }
            Err(error)
        }
    }
}

async fn download_inner(app: &AppHandle, state: &AppState, id: &str) -> Result<()> {
    validate_model_id(id)?;
    let entry = catalog_entry(id)?;

    {
        let mut active = lock(&state.downloading);
        if !active.insert(id.to_string()) {
            return Err(AppError::new(
                code::MODEL_DOWNLOAD_IN_PROGRESS,
                format!("Model '{id}' is already downloading."),
            ));
        }
    }
    let _guard = DownloadGuard {
        active: Arc::clone(&state.downloading),
        id: id.to_string(),
    };

    let expected = entry.sha256;
    let directory = models_dir(app)?;
    std::fs::create_dir_all(&directory).map_err(|error| {
        AppError::caused_by(code::MODEL_IO, "Cannot create the models directory", error)
    })?;

    let client = reqwest::Client::builder()
        .user_agent("transcriptor-desktop/0.1")
        .build()
        .map_err(|error| {
            AppError::caused_by(code::MODEL_DOWNLOAD_FAILED, "Cannot create HTTP client", error)
        })?;
    let response = client
        .get(entry.source)
        .send()
        .await
        .map_err(|error| {
            AppError::caused_by(code::MODEL_DOWNLOAD_FAILED, "Model download request failed", error)
        })?
        .error_for_status()
        .map_err(|error| {
            AppError::caused_by(code::MODEL_DOWNLOAD_FAILED, "Model download was rejected", error)
        })?;
    let total = response.content_length().unwrap_or(0);

    let part_path = directory.join(format!("{id}.bin.part"));
    let _partial_guard = PartialModelGuard {
        path: part_path.clone(),
    };
    let mut file = tokio::fs::File::create(&part_path).await.map_err(|error| {
        AppError::caused_by(code::MODEL_IO, "Cannot create the model download file", error)
    })?;

    let mut hasher = Sha256::new();
    let mut downloaded = 0u64;
    let mut last_percent = 0u8;
    let mut stream = response.bytes_stream();
    while let Some(next) = stream.next().await {
        let bytes = next.map_err(|error| {
            AppError::caused_by(code::MODEL_DOWNLOAD_FAILED, "Model download stream failed", error)
        })?;
        file.write_all(&bytes).await.map_err(|error| {
            AppError::caused_by(code::MODEL_IO, "Cannot write the model download file", error)
        })?;
        hasher.update(&bytes);
        downloaded += bytes.len() as u64;

        let percent = if total > 0 {
            ((downloaded.saturating_mul(100)) / total).min(100) as u8
        } else {
            0
        };
        if percent != last_percent {
            last_percent = percent;
            let detail = if total > 0 {
                format!(
                    "{:.1} / {:.1} MB",
                    downloaded as f64 / 1_000_000.0,
                    total as f64 / 1_000_000.0
                )
            } else {
                format!("{:.1} MB downloaded", downloaded as f64 / 1_000_000.0)
            };
            emit_model_event(
                app,
                ModelEvent::Progress {
                    model_id: id.to_string(),
                    percent,
                    detail: Some(detail),
                },
            )?;
        }
    }
    file.flush().await.map_err(|error| {
        AppError::caused_by(code::MODEL_IO, "Cannot flush the model download file", error)
    })?;
    drop(file);

    if downloaded != entry.size_bytes {
        return Err(AppError::new(
            code::MODEL_DOWNLOAD_FAILED,
            format!(
                "Model '{id}' had an unexpected size ({downloaded} bytes); the download was discarded."
            ),
        ));
    }

    let actual = format!("{:x}", hasher.finalize());
    if !actual.eq_ignore_ascii_case(expected) {
        return Err(AppError::new(
            code::MODEL_CHECKSUM_MISMATCH,
            format!("SHA-256 mismatch for model '{id}'; the downloaded file was discarded."),
        ));
    }

    let final_path = directory.join(format!("{id}.bin"));
    std::fs::rename(&part_path, &final_path).map_err(|error| {
        AppError::caused_by(code::MODEL_IO, "Cannot finalize the model file", error)
    })?;

    let metadata = ModelMetadata {
        id: id.to_string(),
        name: entry.name.to_string(),
        source: entry.source.to_string(),
        size_bytes: downloaded,
        sha256: Some(actual),
        installed_at: chrono::Utc::now().to_rfc3339(),
        recommended: Some(entry.recommended),
        quantization: Some(entry.quantization.to_string()),
        description: Some(entry.description.to_string()),
    };
    let metadata_json = serde_json::to_string_pretty(&metadata).map_err(|error| {
        AppError::caused_by(code::MODEL_METADATA_INVALID, "Cannot serialize model metadata", error)
    })?;
    let metadata_tmp = directory.join(format!("{id}.json.tmp"));
    std::fs::write(&metadata_tmp, metadata_json).map_err(|error| {
        AppError::caused_by(code::MODEL_IO, "Cannot write model metadata", error)
    })?;
    std::fs::rename(&metadata_tmp, directory.join(format!("{id}.json"))).map_err(|error| {
        AppError::caused_by(code::MODEL_IO, "Cannot finalize model metadata", error)
    })?;

    emit_model_event(app, ModelEvent::Done {
        model_id: id.to_string(),
    })?;
    Ok(())
}

pub fn delete(app: &AppHandle, id: &str) -> Result<()> {
    validate_model_id(id)?;
    let directory = models_dir(app)?;
    let model = directory.join(format!("{id}.bin"));
    let metadata = directory.join(format!("{id}.json"));
    if !model.is_file() && !metadata.is_file() {
        return Err(AppError::new(
            code::MODEL_NOT_FOUND,
            format!("Model '{id}' is not installed."),
        ));
    }
    for path in [model, metadata] {
        if path.is_file() {
            std::fs::remove_file(&path).map_err(|error| {
                AppError::caused_by(code::MODEL_IO, "Cannot delete a model file", error)
            })?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::validate_model_id;

    #[test]
    fn model_ids_cannot_escape_the_models_directory() {
        assert!(validate_model_id("base-q5_1").is_ok());
        assert!(validate_model_id("../secret").is_err());
        assert!(validate_model_id("a/b").is_err());
        assert!(validate_model_id("").is_err());
    }
}
