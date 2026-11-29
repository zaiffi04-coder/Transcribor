//! In-memory job registry, cancellation flags, phase reporting and temp cleanup.
//!
//! Every job runs on a blocking Tokio worker. A `TempDirGuard` owns the job's app-private
//! working directory and removes it on success, cancellation or error. Events are emitted
//! with `AppHandle::emit` and match the shared `JobEvent` union exactly.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Instant;

use tauri::{AppHandle, Emitter, Manager};

use crate::audio;
use crate::engine::{self, ChunkRequest};
use crate::error::{code, AppError, Result};
use crate::events::{JobEvent, JOB_EVENT};
use crate::models;
use crate::types::{JobSnapshot, JobStatus, ProgressPhase, Segment, Transcript, TranscriptionRequest};

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn emit(app: &AppHandle, event: JobEvent) -> Result<()> {
    app.emit(JOB_EVENT, event).map_err(|error| {
        AppError::caused_by(code::EVENT_EMIT_FAILED, "Cannot emit job event", error)
    })
}

struct JobState {
    snapshot: JobSnapshot,
    /// Terminal-state guard: prevents duplicate `done`/`error`/`cancelled` events.
    finished: bool,
}

struct Job {
    id: String,
    request: TranscriptionRequest,
    cancel_requested: AtomicBool,
    state: Mutex<JobState>,
    transcript: Mutex<Option<Transcript>>,
    normalized_wav: Mutex<Option<PathBuf>>,
}

impl Job {
    fn new(id: String, request: TranscriptionRequest) -> Self {
        Self {
            id,
            request,
            cancel_requested: AtomicBool::new(false),
            state: Mutex::new(JobState {
                snapshot: JobSnapshot {
                    status: JobStatus::Queued,
                    phase: None,
                    percent: None,
                    detail: None,
                    chunk_index: None,
                    chunk_total: None,
                    eta_ms: None,
                },
                finished: false,
            }),
            transcript: Mutex::new(None),
            normalized_wav: Mutex::new(None),
        }
    }

    fn is_cancelled(&self) -> bool {
        self.cancel_requested.load(Ordering::SeqCst)
    }

    fn try_finish(&self) -> bool {
        let mut state = lock(&self.state);
        if state.finished {
            false
        } else {
            state.finished = true;
            true
        }
    }

    fn set_status(
        &self,
        app: &AppHandle,
        status: JobStatus,
        phase: Option<ProgressPhase>,
        detail: Option<String>,
        percent: Option<u8>,
    ) -> Result<()> {
        if status != JobStatus::Cancelled && self.is_cancelled() {
            return Ok(());
        }
        {
            let mut state = lock(&self.state);
            state.snapshot.status = status;
            state.snapshot.phase = phase;
            state.snapshot.percent = percent;
            state.snapshot.detail = detail.clone();
        }
        emit(
            app,
            JobEvent::Status {
                job_id: self.id.clone(),
                status,
                detail,
            },
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn set_progress(
        &self,
        app: &AppHandle,
        phase: ProgressPhase,
        percent: u8,
        detail: Option<String>,
        chunk_index: Option<usize>,
        chunk_total: Option<usize>,
        eta_ms: Option<u64>,
    ) -> Result<()> {
        if self.is_cancelled() {
            return Ok(());
        }
        {
            let mut state = lock(&self.state);
            state.snapshot.status = match phase {
                ProgressPhase::Queued => JobStatus::Queued,
                ProgressPhase::Probing => JobStatus::Probing,
                ProgressPhase::Extracting => JobStatus::Extracting,
                ProgressPhase::Transcribing => JobStatus::Transcribing,
                ProgressPhase::Merging => JobStatus::Merging,
                ProgressPhase::Exporting => JobStatus::Exporting,
            };
            state.snapshot.phase = Some(phase);
            state.snapshot.percent = Some(percent);
            state.snapshot.detail = detail.clone();
            state.snapshot.chunk_index = chunk_index;
            state.snapshot.chunk_total = chunk_total;
            state.snapshot.eta_ms = eta_ms;
        }
        emit(
            app,
            JobEvent::Progress {
                job_id: self.id.clone(),
                phase,
                percent,
                detail,
                chunk_index,
                chunk_total,
                eta_ms,
            },
        )
    }

    fn check_cancelled(&self, app: &AppHandle) -> Result<()> {
        if self.is_cancelled() {
            self.finish_cancelled(app)?;
            return Err(AppError::new(
                code::JOB_CANCELLED,
                "Job was cancelled; temporary files are being removed.",
            ));
        }
        Ok(())
    }

    fn finish_cancelled(&self, app: &AppHandle) -> Result<()> {
        if !self.try_finish() {
            return Ok(());
        }
        lock(&self.state).snapshot.status = JobStatus::Cancelled;
        emit(
            app,
            JobEvent::Status {
                job_id: self.id.clone(),
                status: JobStatus::Cancelled,
                detail: Some("Cancelled; temporary files removed".to_string()),
            },
        )
    }

    fn finish_error(&self, app: &AppHandle, error: &AppError) -> Result<()> {
        if !self.try_finish() {
            return Ok(());
        }
        lock(&self.state).snapshot.status = JobStatus::Error;
        emit(
            app,
            JobEvent::Error {
                job_id: self.id.clone(),
                message: error.message.clone(),
                code: Some(error.code),
            },
        )?;
        emit(
            app,
            JobEvent::Status {
                job_id: self.id.clone(),
                status: JobStatus::Error,
                detail: Some(error.message.clone()),
            },
        )
    }

    fn finish_done(&self, app: &AppHandle, transcript: Transcript) -> Result<()> {
        if !self.try_finish() {
            return Ok(());
        }
        *lock(&self.transcript) = Some(transcript.clone());
        lock(&self.state).snapshot.status = JobStatus::Done;
        emit(
            app,
            JobEvent::Result {
                job_id: self.id.clone(),
                transcript,
            },
        )?;
        emit(
            app,
            JobEvent::Status {
                job_id: self.id.clone(),
                status: JobStatus::Done,
                detail: None,
            },
        )
    }
}

#[derive(Default)]
pub struct JobRegistry {
    jobs: Mutex<HashMap<String, Arc<Job>>>,
}

impl JobRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    fn insert(&self, job: Arc<Job>) {
        lock(&self.jobs).insert(job.id.clone(), job);
    }

    fn get(&self, id: &str) -> Option<Arc<Job>> {
        lock(&self.jobs).get(id).cloned()
    }

    pub fn snapshot(&self, id: &str) -> Option<JobSnapshot> {
        self.get(id).map(|job| lock(&job.state).snapshot.clone())
    }

    pub fn transcript(&self, id: &str) -> Option<Transcript> {
        self.get(id)
            .and_then(|job| lock(&job.transcript).clone())
    }
}

/// Owns a job's app-private working directory. Cleanup happens on every exit path.
struct TempDirGuard {
    path: PathBuf,
    job_id: String,
}

impl TempDirGuard {
    fn new(app: &AppHandle, job_id: &str) -> Result<Self> {
        let base = app.path().app_data_dir().map_err(|error| {
            AppError::caused_by(code::APP_DATA_UNAVAILABLE, "Cannot resolve app data directory", error)
        })?
        .join("jobs");
        std::fs::create_dir_all(&base).map_err(|error| {
            AppError::caused_by(code::INTERNAL, "Cannot create job working directory", error)
        })?;
        let path = base.join(job_id);
        if path.exists() {
            std::fs::remove_dir_all(&path).map_err(|error| {
                AppError::caused_by(code::INTERNAL, "Cannot clear stale job directory", error)
            })?;
        }
        std::fs::create_dir_all(&path).map_err(|error| {
            AppError::caused_by(code::INTERNAL, "Cannot create job working directory", error)
        })?;
        Ok(Self {
            path,
            job_id: job_id.to_string(),
        })
    }

    fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        // Drop cannot return an error; log the job id only (never a full local path).
        if let Err(error) = std::fs::remove_dir_all(&self.path) {
            eprintln!(
                "transcriptor: temp cleanup failed for job {}: {}",
                self.job_id, error
            );
        }
    }
}

/// Validate, register and dispatch a job. The caller may pass a stable id so the WebView
/// can attach its event listener before invoking the command (no event race).
pub fn start_job(
    app: &AppHandle,
    registry: &JobRegistry,
    request: TranscriptionRequest,
    job_id: Option<String>,
) -> Result<String> {
    if request.media_name.trim().is_empty() || request.model_id.trim().is_empty() {
        return Err(AppError::new(
            code::INVALID_INPUT,
            "Media name and model id are required.",
        ));
    }
    audio::validate_media_path(&request.media_path)?;
    models::installed_model_path(app, &request.model_id)?;

    let id = job_id
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let job = Arc::new(Job::new(id.clone(), request));
    registry.insert(Arc::clone(&job));

    job.set_status(
        app,
        JobStatus::Queued,
        Some(ProgressPhase::Queued),
        Some("Job queued".to_string()),
        Some(0),
    )?;

    let worker_app = app.clone();
    let worker_job = Arc::clone(&job);
    // Heavy native work stays off the UI/async runtime thread.
    tokio::task::spawn_blocking(move || {
        if let Err(error) = run_pipeline(&worker_app, &worker_job) {
            // `finish_error` is a no-op if cancel already emitted the terminal event.
            if let Err(emit_error) = worker_job.finish_error(&worker_app, &error) {
                eprintln!("transcriptor: cannot emit job error: {emit_error}");
            }
        }
    });

    Ok(id)
}

fn run_pipeline(app: &AppHandle, job: &Arc<Job>) -> Result<()> {
    let temp = TempDirGuard::new(app, &job.id)?;
    job.check_cancelled(app)?;

    // Phase 1: probing (path validation; ffprobe when configured).
    job.set_status(
        app,
        JobStatus::Probing,
        Some(ProgressPhase::Probing),
        Some("Validating media file".to_string()),
        Some(0),
    )?;
    job.set_progress(
        app,
        ProgressPhase::Probing,
        20,
        Some("Validating media file".to_string()),
        None,
        None,
        None,
    )?;
    let probe = audio::probe_for_pipeline(&job.request.media_path)?;
    job.set_progress(app, ProgressPhase::Probing, 100, probe.note.clone(), None, None, None)?;
    job.check_cancelled(app)?;

    // Phase 2: extraction to 16 kHz mono PCM16 WAV.
    job.set_status(
        app,
        JobStatus::Extracting,
        Some(ProgressPhase::Extracting),
        Some("Normalizing audio".to_string()),
        Some(0),
    )?;
    job.set_progress(
        app,
        ProgressPhase::Extracting,
        10,
        Some("ffmpeg: 16 kHz mono PCM16 WAV".to_string()),
        None,
        None,
        None,
    )?;
    let extracted = audio::extract_audio(&job.request.media_path, temp.path())?;
    *lock(&job.normalized_wav) = Some(PathBuf::from(&extracted.wav_path));
    job.set_progress(
        app,
        ProgressPhase::Extracting,
        100,
        Some("Normalized WAV ready".to_string()),
        None,
        None,
        None,
    )?;
    job.check_cancelled(app)?;

    // Phase 3: inference. The engine is intentionally unconfigured for now.
    job.set_status(
        app,
        JobStatus::Transcribing,
        Some(ProgressPhase::Transcribing),
        Some("Running local Whisper".to_string()),
        Some(0),
    )?;
    let model_path = models::installed_model_path(app, &job.request.model_id)?;
    let wav_path = lock(&job.normalized_wav)
        .clone()
        .ok_or_else(|| AppError::new(code::INTERNAL, "Normalized WAV is missing"))?;
    // TODO: real chunk planner with 1-3 s overlap. For now there is one whole-file window,
    // which is enough to surface chunk progress fields and to fail honestly at the engine.
    let chunks = vec![ChunkRequest {
        wav_path,
        model_path,
        language: job.request.language.clone(),
        chunk_index: 1,
    }];
    let chunk_total = chunks.len();
    let engine = engine::engine();
    let mut segments: Vec<Segment> = Vec::new();
    for (offset, chunk) in chunks.iter().enumerate() {
        job.check_cancelled(app)?;
        let chunk_index = offset + 1;
        let started = Instant::now();
        job.set_progress(
            app,
            ProgressPhase::Transcribing,
            ((offset * 100) / chunk_total) as u8,
            Some(format!("Transcribing chunk {chunk_index} of {chunk_total}")),
            Some(chunk_index),
            Some(chunk_total),
            None,
        )?;
        let chunk_segments = engine.transcribe_chunk(chunk)?;
        if !chunk_segments.is_empty() {
            emit(
                app,
                JobEvent::Partial {
                    job_id: job.id.clone(),
                    segments: chunk_segments.clone(),
                },
            )?;
            segments.extend(chunk_segments);
        }
        let elapsed_ms = started.elapsed().as_millis() as u64;
        job.set_progress(
            app,
            ProgressPhase::Transcribing,
            ((chunk_index * 100) / chunk_total) as u8,
            Some(format!(
                "Chunk {chunk_index} of {chunk_total} finished in {elapsed_ms} ms"
            )),
            Some(chunk_index),
            Some(chunk_total),
            None,
        )?;
    }
    job.check_cancelled(app)?;

    // Phase 4: merge. Overlap dedupe/offsets live in @transcriptor/core; native side
    // sorts and passes segments through without inventing content.
    job.set_status(
        app,
        JobStatus::Merging,
        Some(ProgressPhase::Merging),
        Some("Merging segments".to_string()),
        Some(90),
    )?;
    segments.sort_by_key(|segment| segment.start_ms);
    job.set_progress(
        app,
        ProgressPhase::Merging,
        100,
        Some("Segments merged".to_string()),
        None,
        None,
        None,
    )?;

    let transcript = Transcript {
        job_id: job.id.clone(),
        media_name: job.request.media_name.clone(),
        language: job.request.language.clone(),
        model_id: job.request.model_id.clone(),
        created_at: chrono::Utc::now().to_rfc3339(),
        duration_ms: probe.duration_ms,
        segments,
    };
    job.finish_done(app, transcript)?;
    Ok(())
}

pub fn cancel(app: &AppHandle, registry: &JobRegistry, id: &str) -> Result<()> {
    let job = registry
        .get(id)
        .ok_or_else(|| AppError::new(code::JOB_NOT_FOUND, "Job id is unknown."))?;
    // A finished job must not be flipped back to `cancelled` by a late UI click.
    if lock(&job.state).finished {
        return Ok(());
    }
    if !job.cancel_requested.swap(true, Ordering::SeqCst) {
        job.set_status(
            app,
            JobStatus::Cancelled,
            None,
            Some("Cancellation requested; cleaning up".to_string()),
            None,
        )?;
        job.try_finish();
    }
    Ok(())
}

pub fn emit_export_progress(
    app: &AppHandle,
    registry: &JobRegistry,
    job_id: &str,
    percent: u8,
    detail: &str,
) -> Result<()> {
    let job = registry
        .get(job_id)
        .ok_or_else(|| AppError::new(code::JOB_NOT_FOUND, "Job id is unknown."))?;
    job.set_status(
        app,
        JobStatus::Exporting,
        Some(ProgressPhase::Exporting),
        Some(detail.to_string()),
        Some(percent),
    )?;
    job.set_progress(
        app,
        ProgressPhase::Exporting,
        percent,
        Some(detail.to_string()),
        None,
        None,
        None,
    )
}

pub fn emit_export_finished(
    app: &AppHandle,
    registry: &JobRegistry,
    job_id: &str,
) -> Result<()> {
    let job = registry
        .get(job_id)
        .ok_or_else(|| AppError::new(code::JOB_NOT_FOUND, "Job id is unknown."))?;
    job.set_status(app, JobStatus::Done, None, Some("Export saved".to_string()), None)
}
