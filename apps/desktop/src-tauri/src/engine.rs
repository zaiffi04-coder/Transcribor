//! Local Whisper inference using pinned `whisper-rs`.
//!
//! The adapter never sends audio or transcript text to a network service. It reads a
//! normalized 16 kHz mono PCM16 WAV, splits it into 30 s windows with 1 s overlap, runs
//! whisper.cpp on a blocking worker, and merges the windows back into a single timeline.
//! Cancellation is checked between windows and inside inference through Whisper's abort
//! callback, so a long job can be stopped promptly.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use hound::{SampleFormat, WavReader};
use whisper_rs::{
    convert_integer_to_float_audio, FullParams, SamplingStrategy, WhisperContext,
    WhisperContextParameters,
};

use crate::error::{code, AppError, Result};
use crate::types::Segment;

const SAMPLE_RATE_HZ: usize = 16_000;
const CHUNK_MS: u64 = 30_000;
const OVERLAP_MS: u64 = 1_000;

#[derive(Debug, Clone)]
pub struct ChunkRequest {
    /// Normalized 16 kHz mono PCM16 WAV file (never raw bytes over the bridge).
    pub wav_path: std::path::PathBuf,
    /// Installed, checksum-verified model file in the app-private models directory.
    pub model_path: std::path::PathBuf,
    /// `auto` or a language code; `None`/`auto` enables Whisper language detection.
    pub language: Option<String>,
    pub chunk_index: usize,
}

#[derive(Debug, Clone)]
pub struct TranscriptionOutput {
    pub segments: Vec<Segment>,
    pub chunk_count: usize,
}

/// Called after each inference window with 1-based chunk numbers and all merged
/// absolute-timeline segments so far. The UI receives these as partial/result events.
pub type ChunkCallback<'a> = dyn Fn(usize, usize, &[Segment]) -> Result<()> + 'a;

pub trait WhisperEngine: Send + Sync {
    fn transcribe(
        &self,
        request: &ChunkRequest,
        cancel: Arc<AtomicBool>,
        on_chunk: &ChunkCallback<'_>,
    ) -> Result<TranscriptionOutput>;
}

/// Real local engine. Construction is cheap; the model context is loaded per job so a
/// cancellation can release it immediately when the worker returns.
pub struct WhisperRsEngine;

impl WhisperEngine for WhisperRsEngine {
    fn transcribe(
        &self,
        request: &ChunkRequest,
        cancel: Arc<AtomicBool>,
        on_chunk: &ChunkCallback<'_>,
    ) -> Result<TranscriptionOutput> {
        if cancel.load(Ordering::SeqCst) {
            return Err(cancelled());
        }

        let samples = read_wav_pcm16(&request.wav_path)?;
        if samples.is_empty() {
            return Err(AppError::new(
                code::INFERENCE_FAILED,
                "The normalized WAV contains no audio samples.",
            ));
        }

        let chunk_samples = (CHUNK_MS as usize) * SAMPLE_RATE_HZ / 1000;
        let overlap_samples = (OVERLAP_MS as usize) * SAMPLE_RATE_HZ / 1000;
        let step_samples = chunk_samples.saturating_sub(overlap_samples);
        let chunk_count = samples.len().div_ceil(step_samples);

        let context = WhisperContext::new_with_params(
            &request.model_path,
            WhisperContextParameters::default(),
        )
        .map_err(|error| {
            AppError::caused_by(code::INFERENCE_FAILED, "Cannot load the local model", error)
        })?;
        let mut state = context.create_state().map_err(|error| {
            AppError::caused_by(code::INFERENCE_FAILED, "Cannot create a Whisper state", error)
        })?;

        let language = request
            .language
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned);
        let threads = std::thread::available_parallelism()
            .map(|value| value.get())
            .unwrap_or(4)
            .clamp(1, 4) as i32;

        let mut timeline: Vec<ChunkTimeline> = Vec::new();
        let mut merged: Vec<Segment> = Vec::new();

        for chunk_number in 1..=chunk_count {
            if cancel.load(Ordering::SeqCst) {
                return Err(cancelled());
            }
            let start_sample = (chunk_number - 1) * step_samples;
            let end_sample = (start_sample + chunk_samples).min(samples.len());
            let start_ms = sample_to_ms(start_sample);
            let window = &samples[start_sample..end_sample];

            let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
            params.set_n_threads(threads);
            params.set_translate(false);
            params.set_no_context(true);
            params.set_print_progress(false);
            params.set_print_realtime(false);
            params.set_print_timestamps(false);
            match language.as_deref() {
                None | Some("auto") => {
                    params.set_language(None);
                    params.set_detect_language(true);
                }
                Some(value) => {
                    params.set_language(Some(value));
                    params.set_detect_language(false);
                }
            }

            // The abort closure only borrows an Arc owned by this job. It cannot outlive
            // `state.full`, which consumes `params` before this loop iteration ends.
            let abort_flag = Arc::clone(&cancel);
            params.set_abort_callback_safe(move || abort_flag.load(Ordering::SeqCst));

            if let Err(error) = state.full(params, window) {
                if cancel.load(Ordering::SeqCst) {
                    return Err(cancelled());
                }
                return Err(AppError::caused_by(
                    code::INFERENCE_FAILED,
                    format!("Whisper inference failed in chunk {chunk_number} of {chunk_count}"),
                    error,
                ));
            }
            if cancel.load(Ordering::SeqCst) {
                return Err(cancelled());
            }

            let mut chunk_segments = Vec::new();
            for (index, segment) in state.as_iter().enumerate() {
                let text = normalize(&segment.to_str_lossy().map_err(|error| {
                    AppError::caused_by(code::INFERENCE_FAILED, "Invalid segment text", error)
                })?);
                if text.is_empty() {
                    continue;
                }
                // whisper.cpp reports timestamps in centiseconds.
                chunk_segments.push(Segment {
                    id: format!("chunk-{chunk_number}-seg-{}", index + 1),
                    start_ms: (segment.start_timestamp() as u64).saturating_mul(10),
                    end_ms: (segment.end_timestamp() as u64).saturating_mul(10),
                    text,
                    confidence: None,
                    words: None,
                });
            }

            timeline.push(ChunkTimeline {
                chunk_start_ms: start_ms,
                overlap_ms: OVERLAP_MS,
                segments: chunk_segments,
            });
            merged = merge_chunk_segments(&timeline);
            on_chunk(chunk_number, chunk_count, &merged)?;
        }

        // The per-chunk merge already orders and dedupes; re-normalize ids once at the end.
        for (index, segment) in merged.iter_mut().enumerate() {
            segment.id = format!("seg-{}", index + 1);
        }

        Ok(TranscriptionOutput {
            segments: merged,
            chunk_count,
        })
    }
}

pub fn engine() -> Arc<dyn WhisperEngine> {
    Arc::new(WhisperRsEngine)
}

fn cancelled() -> AppError {
    AppError::new(
        code::JOB_CANCELLED,
        "Job was cancelled; temporary files are being removed.",
    )
}

fn sample_to_ms(sample: usize) -> u64 {
    (sample as u64).saturating_mul(1000) / SAMPLE_RATE_HZ as u64
}

fn read_wav_pcm16(path: &Path) -> Result<Vec<f32>> {
    let mut reader = WavReader::open(path).map_err(|error| {
        AppError::caused_by(code::INFERENCE_FAILED, "Cannot open the normalized WAV", error)
    })?;
    let spec = reader.spec();
    if spec.channels != 1
        || spec.sample_rate != SAMPLE_RATE_HZ as u32
        || spec.bits_per_sample != 16
        || spec.sample_format != SampleFormat::Int
    {
        return Err(AppError::new(
            code::INFERENCE_FAILED,
            "Whisper requires 16 kHz mono PCM16 WAV input.",
        ));
    }

    let pcm: Vec<i16> = reader
        .samples::<i16>()
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(|error| {
            AppError::caused_by(code::INFERENCE_FAILED, "Cannot read WAV samples", error)
        })?;
    let mut float_samples = vec![0.0_f32; pcm.len()];
    convert_integer_to_float_audio(&pcm, &mut float_samples).map_err(|error| {
        AppError::caused_by(code::INFERENCE_FAILED, "Cannot convert PCM16 samples", error)
    })?;
    Ok(float_samples)
}

#[derive(Debug, Clone)]
struct ChunkTimeline {
    chunk_start_ms: u64,
    overlap_ms: u64,
    segments: Vec<Segment>,
}

/// Port of `mergeChunkSegments` from `packages/core`: offset each window into media time
/// and drop conservative duplicates from the overlap region.
fn merge_chunk_segments(chunks: &[ChunkTimeline]) -> Vec<Segment> {
    let mut ordered: Vec<&ChunkTimeline> = chunks.iter().collect();
    ordered.sort_by_key(|chunk| chunk.chunk_start_ms);
    let mut merged: Vec<Segment> = Vec::new();

    for chunk in ordered {
        let offset = chunk.chunk_start_ms;
        let overlap_end = offset.saturating_add(chunk.overlap_ms);
        let mut segments = chunk.segments.clone();
        segments.sort_by_key(|segment| (segment.start_ms, segment.end_ms));

        for mut segment in segments {
            if normalize(&segment.text).is_empty() {
                continue;
            }
            let start_ms = segment.start_ms.saturating_add(offset);
            let end_ms = segment.end_ms.saturating_add(offset).max(start_ms + 1);
            segment.start_ms = start_ms;
            segment.end_ms = end_ms;
            segment.text = normalize(&segment.text);

            if start_ms < overlap_end && !merged.is_empty() {
                let cmp = normalize_cmp(&segment.text);
                let duplicate = merged.iter().rev().take(8).any(|previous| {
                    let same_text = normalize_cmp(&previous.text) == cmp;
                    let close_time = previous.start_ms.abs_diff(start_ms) <= chunk.overlap_ms + 1500;
                    let covered = start_ms >= previous.start_ms.saturating_sub(250)
                        && end_ms <= previous.end_ms.saturating_add(250);
                    same_text && (close_time || covered)
                });
                if duplicate {
                    continue;
                }
            }
            merged.push(segment);
        }
    }

    merged.sort_by_key(|segment| (segment.start_ms, segment.end_ms));
    merged
}

fn normalize(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn normalize_cmp(text: &str) -> String {
    normalize(text)
        .to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric() || c.is_whitespace())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::{merge_chunk_segments, normalize_cmp, ChunkTimeline, Segment};

    fn segment(start_ms: u64, end_ms: u64, text: &str) -> Segment {
        Segment {
            id: String::new(),
            start_ms,
            end_ms,
            text: text.to_string(),
            confidence: None,
            words: None,
        }
    }

    #[test]
    fn chunks_are_offset_and_overlap_duplicates_dropped() {
        let merged = merge_chunk_segments(&[
            ChunkTimeline {
                chunk_start_ms: 0,
                overlap_ms: 1000,
                // The repeated phrase lives in the 29-30 s overlap region of
                // the first window and at the start of the second window.
                segments: vec![segment(29_000, 30_000, "Hello world")],
            },
            ChunkTimeline {
                chunk_start_ms: 29_000,
                overlap_ms: 1000,
                segments: vec![
                    segment(0, 1000, "Hello world"),
                    segment(1500, 4500, "second window"),
                ],
            },
        ]);
        let texts: Vec<&str> = merged.iter().map(|item| item.text.as_str()).collect();
        assert_eq!(texts, vec!["Hello world", "second window"]);
        assert_eq!(merged[1].start_ms, 30_500);
    }

    #[test]
    fn comparison_normalization_ignores_case_and_punctuation() {
        assert_eq!(normalize_cmp("Hello,  World!"), normalize_cmp("hello world"));
    }
}
