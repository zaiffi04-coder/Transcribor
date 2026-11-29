# UI/UX Analysis & Design Direction

Status: **analysis complete; the recommended refactor was implemented in a later pass.** This
document remains the audit record. Current implementation state is in `docs/DESIGN.md`,
`docs/TASKS.md`, and the source under `packages/ui/src/`.

Scope reviewed: **every non-`.git` file in the repository** (33 files), including:

- `packages/ui/src/{App.tsx,mock-provider.ts}` and the UI package config
- `packages/core/src/{types,format,chunk-merge,index}.ts`, both test files, and its package/tsconfig
- `packages/transcription-contract/src/index.ts` and its package/tsconfig
- `apps/desktop/README.md`, `apps/mobile/README.md`
- all docs: `PLAN`, `ARCHITECTURE`, `RULES`, `REFERENCE-ANALYSIS`, `ADR-0001-stack`, `BUILDING`, `CONTRIBUTING`, `SECURITY-PRIVACY`, `TASKS`
- root `README`, `AGENTS.md`, `LICENSE`, `THIRD_PARTY_NOTICES.md`, `.gitignore`, `package.json`

Method: clean-room review of the current code plus the globally installed UI/UX skill packs
(UI UX Pro Max, Taste Skill, Impeccable, Hallmark, Emil Kowalski, XIAS/UX-UI Agent Skills,
Jakub Krehel, unslop). No code or assets from the GPL/unclear-license reference apps were copied.

Verification performed:

- Initial audit: `npm run test:core` → **9/9 passing** (formatters, timestamp math, chunk merge).
- After implementation: `npm test` → **16/16 passing** (10 core + 6 UI helper tests); all five
  TypeScript packages/apps typecheck; both Vite web builds succeed; all workflow YAML files parse.
- Native desktop/Android builds remain unverified locally because Rust/SDK/NDK/ffmpeg are absent;
  GitHub Actions are configured to produce the artifacts (see `docs/CI-PLAN.md`).

---

## 1. Executive summary

The foundation is technically sound: the domain types, event model, exporters, and chunk-merge
logic are already shared and tested. The UI, however, is still a **single-file web demo**, not a
cross-platform product shell. It has no design system, no native file/model integration, no
accessible progress communication, and no mobile-specific behavior.

The highest-value next step is not visual decoration. It is to turn `App.tsx` into a small,
token-driven **workspace shell** wired to an expanded provider contract, with explicit states for
file selection, model installation, phased progress, cancellation, partial/result output, errors,
and export. After that, applying a restrained design language is straightforward.

Recommended product register: **Operate** (a tool people use to finish a job), not Persuade.
The interface should feel calm, precise, local, and private — not like a marketing site.

---

## 2. Current flow (as built at audit time)

The table below is the pre-refactor baseline, retained for traceability. The shipped flow now uses
native `pickMedia()`/`saveExport()`, the expanded provider contract, and the components in §6.

| Step | Current behavior | Gap |
|---|---|---|
| Open app | Heading + subtitle + native `<input type="file">` | No landing/empty state, no drag-drop, no recent jobs, no platform adaptation |
| Pick media | `File` object; `(f as any).path || f.name` | `File.path` is not a WebView API; Tauri/Capacitor need a native `pickMedia()` contract method |
| Choose model | `<select>` populated from `listModels()`; default id is hardcoded `base-q5_1` | `[download]` label is displayed but no install action; default initializer prevents the first model from being selected when the list differs |
| Start | `provider.startJob(...)` with `language: 'auto'` hardcoded | No language control; no `try/catch` around the call; no validation feedback beyond one string |
| Progress | Status text plus one generic progress bar | Phase, percent, chunk/total, ETA, and partial segments are not surfaced coherently; `progress ? ...` hides 0%; status gets overwritten by progress text |
| Cancel | Button enabled whenever `jobId` exists | Stays enabled after `done`/`error`; no confirmation, no "cancelling…" state, no cleanup feedback |
| Output | `<pre>` with `[start-end] text` lines | Read-only preview, no copy/search/edit, no per-segment actions, no word timing display |
| Export | Four buttons create a Blob download in the WebView | No native save-destination flow; no export state/feedback; JSON includes `mediaPath` (privacy concern) |

---

## 3. Findings by severity

> **Implementation status (later pass):** findings **1–10** and **12–13** are addressed by the
> `docs/DESIGN.md` refactor, expanded `TranscriptionProvider`, native adapters, and privacy-safe
> JSON export. Finding **11** is addressed except for unsupported-codec detection (pending native
> probe validation). Finding **14** (job history) remains open. Finding **15** is partially addressed
> by UI helper unit tests; browser smoke/axe tests at 1440/1024/768/390 are still pending.

### Critical — blocks a credible MVP

1. **No native file-selection contract.** RULES and ARCHITECTURE say pass paths/handles, not blobs.
   `App.tsx` falls back to `f.name`, which is not a usable path for native adapters.
   Add `pickMedia()` to `TranscriptionProvider` and remove the `any` cast.

2. **Model management is a dead end.** `downloadModel?`, `deleteModel?`, `sizeBytes`, and
   `installed` exist in the contract/types, but the UI only renders `[download]` text.
   A local-first app must let users install, see progress, verify, and delete models explicitly.

3. **Long-task feedback is too weak.** The product promise is "show phases and allow cancel".
   The UI shows one bar and a rewritten status string. It does not expose chunk numbers,
   elapsed/remaining time, partial results, or a stable phase label. On mobile CPU inference this
   is the difference between "working" and "appears frozen".

4. **Unhandled promise rejections.** `onStart`, `onExport`, `onCancel`, and `listModels()` error
   paths are incomplete or toast-free. `startJob`/`exportTranscript` are not wrapped in
   `try/catch`; a native failure would leave the UI in a misleading state.

5. **Cancel state is incorrect.** Cancel is enabled for any existing `jobId`, including finished
   jobs; there is no terminal-state guard and no visible "cancelling" acknowledgement.

### High — quality and trust

6. **No design system.** All styles are inline: font family, spacing (`24`, `12`, `8`, `4`),
   colors (`#eee`, `#4a8`, `crimson`, `#f7f7f7`), radii, and button styles are hardcoded.
   There is no `DESIGN.md`, no token layer, no dark mode, and no way to keep desktop and mobile
   visually consistent.

7. **Accessibility gaps.** No `role="progressbar"`/`aria-valuenow`, no `aria-live` region for
   status or errors, no explicit focus-visible styling, no landmarks (`main`, `section`), no
   keyboard shortcuts, and default browser buttons are likely under 44px on touch devices.
   Color is the only progress signal.

8. **Mobile is not designed.** The same max-width 900px web layout is used everywhere. There are
   no safe-area insets, no stacked control strategy, no sticky run/export bar, and no adapted
   touch targets. `docs/RULES.md` explicitly requires large touch targets on mobile.

9. **Transcript is not an editor.** `docs/PLAN.md` M4 promises edit/merge/split; the current
   `<pre>` cannot support it. There is no copy-to-clipboard, search, segment selection, or
   timestamp navigation.

10. **Path privacy leak.** `toJson()` serializes the whole `Transcript`, including `mediaPath`.
    `docs/SECURITY-PRIVACY.md` says logs and exports should avoid unnecessary local paths.

### Medium — polish and product completeness

11. **Missing states:** first-run (no models), model downloading, file-invalid/unsupported codec,
    job queued, partial results, cancelled, export success/failure, and retry.

12. **Language selection absent:** `language: 'auto'` is hardcoded despite auto-detect and
    language selection being a stated milestone.

13. **Export destination absent:** native adapters should save to a user-selected location, not
    always trigger a WebView download.

14. **No job history/recent files:** useful for repeat transcription and resuming cancelled jobs.

15. **No UI tests:** core logic has 9 tests; the UI has none. Add smoke tests at 1440/1024/768/390
    and an accessibility pass (focus order, labels, contrast, reduced motion).

---

### Full-repository sweep findings (additional)

These came from files outside the UI/core hot path, after reviewing all 33 tracked files:

12. ~~**Broken UI package entry point (critical).**~~ **Resolved:** `packages/ui/src/index.ts`
    now re-exports `App`, `AppProps`, and `MockTranscriptionProvider`.

13. ~~**License mismatch (critical for shipping).**~~ **Resolved:** project is now MIT licensed and
    `THIRD_PARTY_NOTICES.md` records dependencies and clean-room references.

14. ~~**`.gitignore` blocks required test fixtures (high).**~~ **Resolved:** fixture exceptions
    added for `packages/core/tests/fixtures/**` and `apps/**/tests/fixtures/**`.

15. ~~**Native app directories are placeholder-only (high).**~~ **Resolved:** real Vite/Tauri/Capacitor
    packages, `src-tauri/`, a generated `android/` platform, and adapter implementations (Rust commands
    and Capacitor plugin/JNI stubs) are committed. Whisper inference and audio extraction are still
    explicitly unconfigured, not faked.

16. ~~**Docs drift (medium).**~~ **Resolved:** `CONTRIBUTING.md`, `BUILDING.md`, and both app
    READMEs now match the actual root scripts and toolchain versions.

17. ~~**Privacy promise vs implementation (medium).**~~ **Resolved:** `describeError()` redacts
    paths/emails and extracts error codes; `ErrorBanner` never renders raw `String(e)`; `toJson()`
    omits `mediaPath` unless `includeMediaPath: true` is explicitly requested.

18. ~~**Toolchain config needs verification (medium).**~~ **Resolved:** added
    `allowImportingTsExtensions` / `rewriteRelativeImportExtensions` where needed and Vite-oriented
    settings for both apps; typechecks and web builds pass locally in a symlink-capable directory.

---

## 4. Recommended design system

Create `docs/DESIGN.md` as the single source of truth. Keep it deliberately restrained; this is a
utility, and anti-slop rules from Hallmark/Impeccable/Taste apply.

### 4.1 Visual direction

- **Name:** "Quiet Signal".
- **Character:** calm, precise, private, offline-first; dense enough for long transcripts,
  spacious enough for touch.
- **Palette:** warm neutral surfaces (off-white / deep slate) plus one functional accent
  (teal, e.g. OKLCH `oklch(0.55 0.10 175)`), a warning amber, and an error red. No purple→blue
  gradient, no neon glow, no decorative status dots.
- **Type:** system-only stack for offline reliability —
  `ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans"`;
  timestamps and code use `ui-monospace, SFMono-Regular, Menlo, Consolas`.
  No network fonts.
- **Space/radius:** 4px spacing base; radii 4/8/12px; 1px hairline borders; soft shadows only
  where elevation is meaningful (never card-inside-card).
- **Motion:** 120ms micro-feedback, 200ms panel transitions; always provide
  `prefers-reduced-motion: reduce`; never animate `width`/`height`/`top`/`left`.
- **Iconography:** inline SVG from one consistent set (Phosphor/Lucide-style, 1.5–1.75 stroke);
  no emoji as icons.

### 4.2 Token layers

```text
primitive  → semantic                 → component
--zinc-50  → --surface-app            → --button-primary-bg
--teal-600 → --accent-solid           → --progress-fill
--red-600  → --text-error             → --error-banner-border
--space-3  → --control-padding-y      → --file-card-padding
```

Semantic tokens must cover light/dark, mobile/desktop, and `reduced-motion`.
Validate contrast (WCAG AA: 4.5:1 text, 3:1 UI) with the installed XIAS token scripts before merge.

---

## 5. Information architecture and layout

### Desktop (Tauri, ≥1024px)

Two-column workspace inside a centered shell (max width ~1200px, gutters grow at 1920px):

```text
┌──────────────────────────────────────────────────────────┐
│ Header: Transcriptor · Local only · [Settings]           │
├──────────────────┬───────────────────────────────────────┤
│ Source panel     │ Output panel                          │
│ 1 Media card     │ Phase stepper + progress + [Cancel]   │
│ 2 Model card     │ Transcript toolbar: search/copy/edit  │
│ 3 Language       │ Segment list (editable)               │
│ 4 [Transcribe]   │ Export bar: TXT SRT VTT JSON          │
└──────────────────┴───────────────────────────────────────┘
```

Keyboard: `Ctrl/Cmd+O` pick file, `Ctrl/Cmd+Enter` start, `Esc` cancel, `Ctrl/Cmd+S` export TXT.
Visible focus rings on every interactive element; focus returns to the start button after cancel/error.

### Mobile (Capacitor, 360–430px)

Single-column, scrollable, with:

- sticky top status strip (phase + percent + cancel),
- large touch targets (min 44×44px, 8px+ gaps),
- safe-area insets (`env(safe-area-inset-*)`),
- bottom fixed export bar once a transcript exists,
- no hover-only affordances, no horizontal scroll.

Verify at 1440, 1024, 768, and 390 widths before declaring a UI change done.

---

## 6. Component inventory

| Component | Responsibility | States |
|---|---|---|
| `AppShell` | Header, landmark regions, theme provider | light/dark |
| `MediaPickerCard` | Native file pick, drag-drop, selected file summary | empty / selected / invalid |
| `ModelCard` | Model list, size, quantization, install/download progress, delete | installed / not-installed / downloading / error |
| `LanguageSelect` | Auto-detect + common languages | idle / disabled-during-job |
| `RunControls` | Start, cancel, disable logic, shortcuts | idle / running / cancelling / done |
| `PhaseProgress` | Stepper + determinate bar + chunk count + ETA + aria values | queued → probing → extracting → transcribing → merging → done |
| `PartialResults` | Streaming segments while running | hidden / visible |
| `TranscriptEditor` | Editable segments, search, copy, merge/split (M4) | empty / partial / result / editing |
| `ExportBar` | Format buttons, native save destination, feedback | disabled / exporting / done / error |
| `ErrorBanner` | Inline error summary with retry/dismiss | hidden / visible |
| `ModelManagerDrawer` | Storage usage, delete, checksum info | closed / open |

---

## 7. Explicit state model

| State | UI behavior |
|---|---|
| `idle-no-model` | Empty state: "Install a model to begin"; download CTA |
| `idle-ready` | Media selected, model installed, Start enabled |
| `queued` | Start disabled, Cancel enabled, stepper at 0 |
| `probing` / `extracting` | Phase label, percent, current/total chunks when known |
| `transcribing` | Partial segments stream into output; Cancel remains prominent |
| `merging` | Progress near 90%; output locked from edits until done |
| `done` | Cancel hidden, export enabled, focus moved to output |
| `error` | Error banner with code/message, retry action, temp-cleanup confirmation |
| `cancelled` | Neutral banner, partial output retained if available, temp cleanup note |
| `exporting` / `exported` | Per-format feedback; native save path shown after save |

---

## 8. Contract changes needed

Extend `packages/transcription-contract/src/index.ts`:

```ts
interface TranscriptionProvider {
  // existing methods...
  pickMedia?(): Promise<{ path: string; name: string; durationMs?: number }>;
  saveExport?(jobId: string, format: ExportFormat, suggestedName: string): Promise<{ path: string }>;
  getJob?(jobId: string): Promise<{ status: JobStatus; phase?: string; percent?: number } | null>;
}
```

Also:

- Emit `{ type: 'status', status: 'cancelled' }` from native adapters on cancel (already in `JobStatus`).
- Add `detail`/`chunkIndex`/`chunkTotal` to `progress` events for ETA rendering.
- Make `downloadModel` and `deleteModel` non-optional for adapters that expose model management,
  or add a capability flag so the UI can hide unsupported controls instead of showing dead affordances.
- Remove `mediaPath` from default JSON export (or gate behind explicit "include source path" toggle).

---

## 9. Accessibility and quality gates

Adopt these as definition-of-done for UI work:

1. Semantic landmarks: `header`, `main`, `section`, `footer`; one `h1`; logical heading order.
2. Every control has an accessible name; file input and select use real `<label>`s.
3. Progress uses `role="progressbar"`, `aria-valuemin/max/now`, and an `aria-live="polite"` status line.
4. Errors use `role="alert"` with a plain-language message plus optional code.
5. `:focus-visible` ring: 2px accent, 2px offset; never remove outlines without replacement.
6. Touch targets ≥44×44px with ≥8px separation; no hover-only actions.
7. Contrast ≥4.5:1 for text, ≥3:1 for UI boundaries; validate tokens, don't eyeball.
8. `prefers-reduced-motion` disables non-essential transitions.
9. Keyboard-only pass: pick, start, cancel, export, dismiss error.
10. Render checks at 1440/1024/768/390; axe-core smoke test in CI.

---

## 10. Integration with existing docs

- `docs/PLAN.md` M1 gains explicit UI/UX deliverables (design tokens, accessible shell, model manager UI).
- `docs/TASKS.md` "Now" gains UI/UX tasks before native adapters are wired.
- `docs/RULES.md` UX rules remain authoritative; this document operationalizes them.

Recommended order:

1. Write `docs/DESIGN.md` with tokens and component rules (no code).
2. Refactor `App.tsx` into the components in §6 without changing behavior.
3. Extend the provider contract (§8) and wire native file picking/model install.
4. Implement `PhaseProgress`, `ErrorBanner`, and correct cancel semantics.
5. Add the transcript editor and native export destination.
6. Add UI smoke + accessibility tests; then do the visual polish pass using the installed skills.

---

## Appendix: globally installed skills used for this review

Manifest: `~/.config/opencode/skill-install-manifest.md` (73 skills).

- **UI UX Pro Max** (7 skills): design intelligence, styles, palettes, UX guidelines, stacks.
- **Taste Skill** (1): anti-slop website craft and browser gate.
- **Impeccable** (1, OpenCode variant): critique/audit/polish workflow and `DESIGN.md` capture.
- **Hallmark** (1): anti-slop floor, tokens, themes, `sloplint`.
- **Emil Kowalski skills** (20): motion, gestures, animation polish, design engineering judgment.
- **XIAS / UX-UI Agent Skills** (26 + kit): DTCG tokens, WCAG gates, design review, UX writing.
- **Jakub Krehel skills** (16): typography, colors, layout, accessibility, interface review.
- **unslop** (1): detects and fixes generic AI-looking UI patterns.

IDs are namespaced (e.g. `uipro-*`, `emil-*`, `xias-*`, `jakub-*`) to prevent collisions;
paths inside `SKILL.md` files were rewritten to absolute installed locations where upstream
assumed Claude/Codex environment variables.
