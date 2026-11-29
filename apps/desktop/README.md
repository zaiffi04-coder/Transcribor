# Desktop App (Tauri v2)

Stack: **Tauri v2 + React + Vite + TypeScript + Rust**.

## Current state

The shell and adapter are implemented:

- `src/main.tsx` — mounts `@transcriptor/ui` with `TauriTranscriptionProvider`.
- `src/provider.ts` — provider contract implementation (native pick/save, events, cancellation).
- `src-tauri/src/` — Rust commands for models, jobs, probe/extract, export, and event emission.
- `src-tauri/` — Rust library/binary, Tauri config, dialog capabilities, and placeholder icons.
- `index.html`, `vite.config.ts`, `tsconfig.json` — Vite/TypeScript setup.

Whisper inference is not yet configured (`UnconfiguredEngine` returns `ENGINE_NOT_CONFIGURED`), and
ffmpeg/ffprobe are optional sidecars that must be supplied before probe/extract work. Cancellation,
phased progress, temp cleanup, model storage, and export are already implemented. See `docs/TASKS.md`.

## Development

From the repository root:

```bash
npm ci
npm run dev:desktop
```

## Production build

```bash
npm run tauri:build -- --bundles nsis
```

Output: `src-tauri/target/release/bundle/nsis/*.exe`.

GitHub Actions uses the same command via `.github/workflows/_build-desktop.yml`.

## Prerequisites

- Node.js 22 (see root `.nvmrc`)
- Rust stable + cargo
- Tauri system prerequisites for Windows
- Optional pinned FFmpeg sidecar (repo variables `FFMPEG_URL` / `FFMPEG_SHA256`)
