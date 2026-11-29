//! Deterministic native exporters, mirroring `packages/core/src/format.ts`.
//!
//! JSON deliberately omits `mediaPath` (the Rust `Transcript` has no such field), so
//! exports never leak absolute local paths.

use std::path::Path;

use serde::Serialize;

use crate::error::{code, AppError, Result};
use crate::types::{ExportFormat, Segment, Transcript};

fn timestamp(ms: u64, fraction_separator: char) -> String {
    let hours = ms / 3_600_000;
    let minutes = (ms % 3_600_000) / 60_000;
    let seconds = (ms % 60_000) / 1_000;
    let millis = ms % 1_000;
    format!("{hours:02}:{minutes:02}:{seconds:02}{fraction_separator}{millis:03}")
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TranscriptExport<'a> {
    job_id: &'a str,
    media_name: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    language: Option<&'a str>,
    model_id: &'a str,
    created_at: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    duration_ms: Option<u64>,
    segments: &'a [Segment],
}

pub fn format_transcript(transcript: &Transcript, format: ExportFormat) -> Result<String> {
    match format {
        ExportFormat::Txt => Ok(transcript
            .segments
            .iter()
            .map(|segment| {
                format!(
                    "[{} - {}] {}",
                    timestamp(segment.start_ms, '.'),
                    timestamp(segment.end_ms, '.'),
                    segment.text
                )
            })
            .collect::<Vec<_>>()
            .join("\n")),
        ExportFormat::Srt => Ok(transcript
            .segments
            .iter()
            .enumerate()
            .map(|(index, segment)| {
                format!(
                    "{}\n{} --> {}\n{}\n",
                    index + 1,
                    timestamp(segment.start_ms, ','),
                    timestamp(segment.end_ms, ','),
                    segment.text
                )
            })
            .collect::<Vec<_>>()
            .join("\n")),
        ExportFormat::Vtt => {
            let body = transcript
                .segments
                .iter()
                .map(|segment| {
                    format!(
                        "{} --> {}\n{}\n",
                        timestamp(segment.start_ms, '.'),
                        timestamp(segment.end_ms, '.'),
                        segment.text
                    )
                })
                .collect::<Vec<_>>()
                .join("\n");
            Ok(format!("WEBVTT\n\n{body}"))
        }
        ExportFormat::Json => {
            let exportable = TranscriptExport {
                job_id: &transcript.job_id,
                media_name: &transcript.media_name,
                language: transcript.language.as_deref(),
                model_id: &transcript.model_id,
                created_at: &transcript.created_at,
                duration_ms: transcript.duration_ms,
                segments: &transcript.segments,
            };
            serde_json::to_string_pretty(&exportable).map_err(|error| {
                AppError::caused_by(code::INTERNAL, "Cannot serialize transcript to JSON", error)
            })
        }
    }
}

pub fn suggested_name(transcript: &Transcript, format: ExportFormat) -> String {
    let normalized = transcript.media_name.replace('\\', "/");
    let stem = Path::new(&normalized)
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("transcript");
    let safe: String = stem
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .take(80)
        .collect();
    let stem = if safe.is_empty() { "transcript" } else { &safe };
    format!("{stem}.{}", format.extension())
}

#[cfg(test)]
mod tests {
    use super::timestamp;

    #[test]
    fn formats_srt_and_vtt_timestamps() {
        assert_eq!(timestamp(0, ','), "00:00:00,000");
        assert_eq!(timestamp(3_661_005, ','), "01:01:01,005");
        assert_eq!(timestamp(3_661_005, '.'), "01:01:01.005");
    }
}
