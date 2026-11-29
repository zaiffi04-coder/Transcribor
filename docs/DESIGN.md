# Transcriptor Design System — “Quiet Signal”

Status: **implemented in code; remaining verification items are checked off below.** This document
is the single source of truth for the shared React UI used by the Tauri desktop and Capacitor Android
shells. It operationalizes `docs/UIUX-ANALYSIS.md` §§4–9 and supersedes the ad-hoc inline styles that
were previously in `packages/ui/src/App.tsx`. Tokens live in `packages/ui/src/styles.css`; components
live in `packages/ui/src/components/`; one state model lives in `packages/ui/src/use-transcription.ts`.

## 1. Scope and principles

| Principle | Commitment |
|---|---|
| Clean-room | Original design work only. No code, assets, fonts, icons, or copy from SubLyter or ClipCaptions (GPL-3.0 / unclear license). No copied visual branding. |
| Anti-slop | Utility/operate register, not marketing. Restraint over decoration; every visual element carries information. See §8. |
| Local-first | Everything renders offline. System fonts only, inline SVG icons only, no remote assets, no telemetry, no cloud STT in the core path. Privacy is visible: header reads “Local only”. |
| Accessibility | WCAG 2.2 AA, keyboard-complete, ≥44px touch targets, announced state changes, reduced-motion support. Accessibility is part of the component contract, not polish. |
| Shared contract | One token set, one component inventory, both platforms. Platform adapters supply file paths and save destinations; the UI never handles audio blobs. |
| Clarity over cleverness | Plain language, explicit phases, explicit errors, explicit cancellation. No silent failures, no ambiguous spinners. |

Design character: calm, precise, dense enough for long transcripts, spacious enough for touch. One
functional teal accent; warm neutral surfaces. Text and borders do almost all the work.

## 2. Token architecture

Three layers; each layer may only reference the layer above it. Components never hardcode a color,
size, or duration.

```text
primitive            → semantic                 → component
--p-teal-600         → --accent-solid           → --button-primary-bg
--p-warm-50          → --surface-app            → --app-header-bg
--p-red-600          → --status-error-text      → --error-banner-text
--space-3 (12px)     → --control-padding-y      → --file-card-padding
--motion-fast        → --duration-feedback      → --button-transition-duration
```

- **Primitive (`--p-*`):** raw palette and scale values. Theme-independent. Never used directly in
  components.
- **Semantic (`--surface-*`, `--text-*`, `--accent-*`, `--status-*`, `--space-*`, etc.):** intent and
  theme-aware. Switched by `[data-theme="dark"]` on the root element; also respect
  `prefers-color-scheme` when no explicit user choice exists.
- **Component (`--button-*`, `--file-card-*`, `--progress-*`, `--banner-*`, `--drawer-*`):** thin
  aliases to semantic tokens. These are the only custom properties component CSS should consume.

```css
:root {
  --surface-app: var(--p-warm-50);
  --accent-solid: var(--p-teal-600);
  --text-error: var(--p-red-600);
}

[data-theme="dark"] {
  --surface-app: var(--p-slate-800);
  --accent-solid: var(--p-teal-400);
  --text-error: var(--p-red-300);
}

@media (prefers-reduced-motion: reduce) {
  :root { --motion-scale: 0; }
}
```

Primitive palette (OKLCH, consistent throughout):

| Group | Tokens |
|---|---|
| Warm neutrals | `--p-warm-0: oklch(1 0 0)` · `--p-warm-25: oklch(0.985 0.008 80)` · `--p-warm-50: oklch(0.965 0.012 80)` · `--p-warm-100: oklch(0.925 0.015 78)` · `--p-warm-200: oklch(0.86 0.018 75)` · `--p-warm-300: oklch(0.72 0.02 72)` |
| Ink / slate | `--p-ink-900: oklch(0.25 0.018 70)` · `--p-ink-700: oklch(0.42 0.02 68)` · `--p-ink-600: oklch(0.48 0.022 66)` · `--p-slate-900: oklch(0.16 0.018 75)` · `--p-slate-800: oklch(0.20 0.018 75)` · `--p-slate-700: oklch(0.26 0.02 75)` · `--p-slate-600: oklch(0.38 0.02 75)` |
| Teal | `--p-teal-700: oklch(0.40 0.09 175)` · `--p-teal-600: oklch(0.47 0.095 175)` · `--p-teal-500: oklch(0.55 0.10 175)` · `--p-teal-400: oklch(0.72 0.10 175)` · `--p-teal-300: oklch(0.82 0.10 175)` |
| Amber | `--p-amber-700: oklch(0.48 0.11 70)` · `--p-amber-500: oklch(0.72 0.12 78)` · `--p-amber-300: oklch(0.84 0.11 85)` |
| Red | `--p-red-700: oklch(0.46 0.17 27)` · `--p-red-500: oklch(0.65 0.18 27)` · `--p-red-300: oklch(0.83 0.13 30)` |
| Green | `--p-green-700: oklch(0.44 0.11 155)` · `--p-green-500: oklch(0.66 0.12 155)` · `--p-green-300: oklch(0.82 0.10 155)` |

## 3. Concrete token tables

### 3.1 Color — semantic tokens

All values are OKLCH. Light values apply at `:root`; dark values apply at `[data-theme="dark"]`.

| Token | Purpose | Light | Dark |
|---|---|---|---|
| `--surface-app` | App/window background | `oklch(0.985 0.008 80)` | `oklch(0.20 0.018 75)` |
| `--surface-raised` | Cards, panels, header, export bar | `oklch(1 0 0)` | `oklch(0.26 0.02 75)` |
| `--surface-sunken` | Progress track, editor canvas, code/timestamp blocks | `oklch(0.965 0.012 80)` | `oklch(0.16 0.018 75)` |
| `--border` | Hairline borders, dividers | `oklch(0.86 0.018 75)` | `oklch(0.38 0.02 75)` |
| `--border-strong` | Active/selected borders, input borders | `oklch(0.72 0.02 72)` | `oklch(0.52 0.022 72)` |
| `--text-primary` | Headings, segment text, primary values | `oklch(0.25 0.018 70)` | `oklch(0.95 0.01 80)` |
| `--text-secondary` | Labels, descriptions, metadata | `oklch(0.42 0.02 68)` | `oklch(0.82 0.015 80)` |
| `--text-muted` | De-emphasized but readable text (counts, hints) | `oklch(0.48 0.022 66)` | `oklch(0.72 0.018 80)` |
| `--accent-solid` | Primary button fill, progress fill, selected marker | `oklch(0.47 0.095 175)` | `oklch(0.72 0.10 175)` |
| `--accent-text` | Accent text/links on `--surface-app` | `oklch(0.44 0.10 175)` | `oklch(0.82 0.10 175)` |
| `--on-accent` | Text/icon on `--accent-solid` | `oklch(1 0 0)` | `oklch(0.18 0.02 75)` |
| `--accent-subtle` | Selected row background, active step tint | `oklch(0.955 0.02 175)` | `oklch(0.27 0.035 175)` |
| `--focus-ring` | Focus indicator (2px, 2px offset) | `oklch(0.47 0.095 175)` | `oklch(0.82 0.10 175)` |
| `--status-warning-text` | Warning copy | `oklch(0.48 0.11 70)` | `oklch(0.84 0.11 85)` |
| `--status-warning-bg` | Warning banner fill | `oklch(0.975 0.02 85)` | `oklch(0.27 0.04 75)` |
| `--status-warning-border` | Warning banner border | `oklch(0.78 0.10 80)` | `oklch(0.52 0.09 80)` |
| `--status-error-text` | Error copy | `oklch(0.46 0.17 27)` | `oklch(0.83 0.13 30)` |
| `--status-error-bg` | Error banner fill | `oklch(0.975 0.015 25)` | `oklch(0.26 0.05 25)` |
| `--status-error-border` | Error banner border | `oklch(0.80 0.09 25)` | `oklch(0.55 0.12 27)` |
| `--status-success-text` | Success copy | `oklch(0.44 0.11 155)` | `oklch(0.82 0.10 155)` |
| `--status-success-bg` | Success banner fill | `oklch(0.97 0.018 155)` | `oklch(0.25 0.035 155)` |
| `--status-success-border` | Success banner border | `oklch(0.80 0.08 155)` | `oklch(0.52 0.08 155)` |

Semantic tokens must be validated with a contrast checker before merge: ≥4.5:1 for text (including
muted text and `--on-accent`) and ≥3:1 for UI boundaries (input borders, focus ring, progress
track/fill distinction). Do not eyeball contrast.

### 3.2 Typography

System-only stack; no `@font-face`, no network fetches.

| Token | Value | Usage |
|---|---|---|
| `--font-sans` | `ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif` | All UI text |
| `--font-mono` | `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` | Timestamps, file paths, error codes |
| `--font-size-xs` / `--line-height-xs` | `12px` / `16px` | Metadata, codes, timestamps |
| `--font-size-sm` / `--line-height-sm` | `13px` / `20px` | Labels, secondary text |
| `--font-size-base` / `--line-height-base` | `14px` / `20px` | Body, controls, transcript text |
| `--font-size-lg` / `--line-height-lg` | `16px` / `24px` | Section headings; mobile input text (prevents iOS zoom) |
| `--font-size-xl` / `--line-height-xl` | `20px` / `28px` | Panel headings |
| `--font-size-2xl` / `--line-height-2xl` | `24px` / `32px` | Single `h1` |
| `--font-weight-regular` / `--font-weight-medium` / `--font-weight-semibold` | `400` / `500` / `600` | Body / labels & active step / headings |
| `--font-mono-size` / `--font-mono-line` | `12px` / `16px`, `font-variant-numeric: tabular-nums` | Timestamp column in transcript |
| `--letter-spacing-normal` | `0` | No tracked-out caps; no decorative letterspacing |

### 3.3 Spacing — 4px base

| Token | Value | Typical use |
|---|---|---|
| `--space-0` | `0` | Reset |
| `--space-1` | `4px` | Icon/text gap, tight padding |
| `--space-2` | `8px` | Control gap, chip padding |
| `--space-3` | `12px` | Card padding (mobile), row padding |
| `--space-4` | `16px` | Card padding (desktop), page inset (mobile) |
| `--space-6` | `24px` | Column gap, section spacing |
| `--space-8` | `32px` | Page inset (desktop), panel padding |
| `--space-12` | `48px` | Large section separation |
| `--space-16` | `64px` | Reserved; rarely used |

Derived: `--size-touch-min: 44px`, `--size-control-height: 32px` (desktop only; mobile controls use
`--size-touch-min`), `--size-header-height: 56px`, `--size-status-strip-height: 40px`,
`--size-export-bar-height: 64px`.

### 3.4 Radius, borders, shadows

| Token | Light | Dark | Notes |
|---|---|---|---|
| `--radius-none` | `0` | `0` | Dividers, full-bleed rows |
| `--radius-sm` | `4px` | `4px` | Inputs, badges, progress track |
| `--radius-md` | `8px` | `8px` | Buttons, banners, text areas |
| `--radius-lg` | `12px` | `12px` | Cards, drawer panel |
| `--border-width` | `1px` | `1px` | Hairline everywhere |
| `--border-hairline` | `1px solid var(--border)` | same | Card and panel edges |
| `--border-input` | `1px solid var(--border-strong)` | same | Inputs and select |
| `--focus-ring-width` | `2px` | `2px` | `outline`, not border |
| `--focus-ring-offset` | `2px` | `2px` | Persistent, never removed |
| `--shadow-raised` | `0 1px 2px oklch(0.25 0.02 70 / 0.08), 0 4px 12px oklch(0.25 0.02 70 / 0.06)` | `0 1px 2px oklch(0 0 0 / 0.40), 0 8px 24px oklch(0 0 0 / 0.32)` | Drawer and menus only |
| `--shadow-flat` | `none` | `none` | Cards, bars, banners |

No glow shadows, no layered card shadows, no glassmorphism/backdrop filters.

### 3.5 Motion and z-index

| Token | Value | Rule |
|---|---|---|
| `--duration-feedback` | `120ms` | Hover/press/checked feedback |
| `--duration-panel` | `200ms` | Drawer and status-strip enter/exit |
| `--motion-scale` | `1` default; `0` under `prefers-reduced-motion: reduce` | Multiply durations; `0` means no transition/animation |
| `--ease-out` | `cubic-bezier(0.2, 0, 0, 1)` | Entrances, color changes |
| `--ease-in-out` | `cubic-bezier(0.4, 0, 0.2, 1)` | Panel moves |
| `--transition-properties` | `color, background-color, border-color, opacity, transform` | Only these properties animate |
| `--z-base` | `0` | Normal flow |
| `--z-raised` | `10` | Sticky column headers |
| `--z-sticky` | `20` | Header, status strip, export bar |
| `--z-dropdown` | `30` | Select menu |
| `--z-drawer` | `40` | Model manager panel |
| `--z-scrim` | `50` | Drawer scrim |
| `--z-alert` | `60` | Error banner |

Never animate `width`, `height`, `top`, `left`, `right`, `bottom`, or `margin`. Progress fill changes
state without a width animation (set the value directly); under reduced motion all non-essential
transitions are disabled, not merely shortened.

### 3.6 Component token aliases

| Component token | Resolves to |
|---|---|
| `--app-header-bg`, `--export-bar-bg`, `--status-strip-bg` | `--surface-raised` |
| `--file-card-bg`, `--model-card-bg`, `--drawer-bg` | `--surface-raised` |
| `--file-card-padding` | `--space-4` desktop / `--space-3` mobile |
| `--button-primary-bg` / `--button-primary-fg` | `--accent-solid` / `--on-accent` |
| `--button-secondary-bg` / `--button-secondary-fg` | `--surface-raised` / `--text-primary` |
| `--button-danger-fg` / `--button-danger-border` | `--status-error-text` / `--status-error-border` |
| `--control-padding-y` / `--control-padding-x` | `--space-2` / `--space-3` |
| `--progress-track-bg` / `--progress-fill-bg` | `--surface-sunken` / `--accent-solid` |
| `--banner-text` / `--banner-bg` / `--banner-border` | `--status-*-text` / `--status-*-bg` / `--status-*-border` |
| `--segment-timestamp-fg` | `--text-muted` with `--font-mono` |
| `--segment-selected-bg` | `--accent-subtle` |
| `--drawer-scrim` | `oklch(0.16 0.018 75 / 0.40)` |

## 4. Component specifications

All components consume only component tokens from §3.6. Inline SVG icons come from one set
(Lucide/Phosphor-style, `1.5`–`1.75` stroke, `currentColor`, 16px/20px); no emoji, no icon fonts.

### 4.1 `AppShell`

- **Purpose:** frame the workspace, establish landmarks, own theme attribute and global shortcuts.
- **Structure:** `header` (wordmark “Transcriptor”, static “Local only” label, Model manager button) →
  `main` with two named `section`s (`Source`, `Output`) → `footer` with build/offline note. Mobile
  inserts the sticky status strip directly below `header` and the fixed export bar above `footer`.
- **States:** light / dark; desktop / mobile.
- **Sizing:** header 56px; max shell width 1200px; focus order header → source → output → export.
- **Tokens:** `--surface-app`, `--surface-raised`, `--border-hairline`, `--space-8` desktop /
  `--space-4` mobile, `--z-sticky`.

### 4.2 `MediaPickerCard`

- **Purpose:** select one audio/video file via native picker or drag-and-drop; summarize selection.
- **Structure:** real `<label>` + visible control (“Choose media”), file name and duration as text,
  inline drop affordance with `aria-describedby` hint, “Replace” action when selected.
- **States:** `empty` (hint + CTA), `selected` (name, size/duration, Replace), `invalid`
  (unsupported codec/size: error text + retry; no fake progress), `picking` (disabled, “Opening…”).
- **Sizing:** desktop drop zone min-height 96px; mobile CTA ≥44×44px; gap `--space-2`.
- **Tokens:** `--file-card-*`, `--text-secondary`, `--border-input`, `--status-error-text`.

### 4.3 `ModelCard`

- **Purpose:** choose installed model; expose install/delete rather than a dead `[download]` label.
- **Structure:** select/list of models with name, quantization, size, “Installed” text, install
  progress and checksum/version note; link to `ModelManagerDrawer`.
- **States:** `installed` (selectable), `not-installed` (Install action), `downloading`
  (determinate bar + cancel install), `error` (message + Retry), `disabled-during-job`.
- **Sizing:** rows ≥44px on mobile; install bar 4px high with text percent alongside.
- **Tokens:** `--model-card-bg`, `--accent-solid`, `--progress-track-bg`, `--text-muted` for size.

### 4.4 `LanguageSelect`

- **Purpose:** choose `auto` or a common language; hardcoded `auto` is removed.
- **Structure:** real `<label>` (“Language”), native `<select>`, options: “Auto-detect” plus supported
  languages in alphabetical order; helper text explains auto-detect cost.
- **States:** `idle`, `disabled-during-job` (visible explanation, not a silently inert control).
- **Sizing:** desktop 32px height; mobile ≥44×44px; full width on mobile.
- **Tokens:** `--border-input`, `--surface-raised`, `--text-primary`, `--focus-ring`.

### 4.5 `RunControls`

- **Purpose:** start and cancel jobs with correct enable/disable logic and keyboard shortcuts.
- **Structure:** primary “Transcribe” button; secondary “Cancel” button shown only while a job can be
  cancelled; shortcut hints in small text.
- **States:** `idle` (Start enabled only when media + installed model selected), `running` (Start
  disabled, Cancel enabled), `cancelling` (Cancel disabled, text “Cancelling…”), `done` (Cancel
  hidden, Start available for a new job), `error` (Start becomes “Retry”).
- **Sizing:** desktop 32px; mobile ≥44×44px with `--space-2` separation.
- **Tokens:** `--button-primary-*`, `--button-danger-*`, `--focus-ring`, `--motion-fast`.

### 4.6 `PhaseProgress`

- **Purpose:** make long CPU work legible; never rely on color alone.
- **Structure:** ordered phase stepper (Queued → Probing → Extracting → Transcribing → Merging →
  Done) with text labels; determinate bar; textual “42%”; chunk `current/total`; elapsed/ETA in
  mono; `role="progressbar"` with `aria-valuemin/max/now`; adjacent `aria-live="polite"` status line.
- **States:** `queued` (0%, step 1 pending), `probing` / `extracting`, `transcribing` (partials stream),
  `merging` (~90%, output locked), `done` (100%), `cancelled` / `error` (bar retains last value and
  status text changes; no reset to zero).
- **Sizing:** stepper text 13px; bar 4px; no decorative dots — active step is indicated by text weight
  and a 2px underline in `--accent-solid`.
- **Tokens:** `--progress-track-bg`, `--progress-fill-bg`, `--accent-subtle`, `--font-mono`, `--text-secondary`.

### 4.7 `PartialResults`

- **Purpose:** show streamed segments while a job runs so the app never looks frozen.
- **Structure:** compact list inside the output panel; each row = mono timestamp + text; text updates in
  place as segments finalize; labelled “Live transcript”.
- **States:** `hidden` (no job), `visible` (transcribing), `retained` (after cancel/error, read-only).
- **Sizing:** row padding `--space-2`; font 13px/20px; no per-row hover-only actions.
- **Tokens:** `--surface-sunken`, `--segment-timestamp-fg`, `--text-primary`, `--border-hairline`.

### 4.8 `TranscriptEditor`

- **Purpose:** review and edit final segments; foundation for M4 merge/split.
- **Structure:** toolbar (search, Copy, Edit toggle, merge/split when implemented) → scrollable
  segment list → optional source-path-free metadata line. `<pre>` is replaced by semantic rows.
- **States:** `empty` (“No transcript yet”), `partial` (from `PartialResults`), `result`
  (read-only by default), `editing` (textarea per segment), `searching` (matches highlighted with
  `--accent-subtle`, not color alone), `locked` (during merging).
- **Sizing:** min-height 240px desktop; ~35vh mobile; each row ≥44px touch; timestamps in a fixed
  64px mono column; text wraps, no horizontal scroll.
- **Tokens:** `--surface-sunken`, `--segment-selected-bg`, `--accent-text`, `--border-hairline`,
  `--font-mono-size`.

### 4.9 `ExportBar`

- **Purpose:** export TXT/SRT/VTT/JSON via the native save-destination contract.
- **Structure:** four format buttons with format labels; per-format status text; saved path shown as
  text after success (no toast); sticky at panel bottom on desktop, fixed at viewport bottom on mobile.
- **States:** `disabled` (no transcript), `exporting` (that format shows “Saving…”, others disabled),
  `done` (saved path + `--status-success-text`), `error` (inline reason + Retry).
- **Sizing:** 40px row desktop; 64px incl. safe-area on mobile; buttons ≥44×44px mobile.
- **Tokens:** `--export-bar-bg`, `--button-secondary-*`, `--status-success-*`, `--z-sticky`,
  `--space-8` bottom padding added to `main` so content is not obscured.

### 4.10 `ErrorBanner`

- **Purpose:** explain what failed, what was cleaned up, and how to recover.
- **Structure:** inline banner above the affected region: icon + plain-language message + optional
  redacted error code (mono) + Retry + Dismiss. `role="alert"`; never raw `String(e)` with paths.
- **States:** `hidden`, `visible-error`, `visible-warning` (e.g. cancelled with retained partials),
  `visible-success` (temp cleanup confirmation).
- **Sizing:** padding `--space-3`; border-left 2px; full width of its region; Dismiss ≥44px mobile.
- **Tokens:** `--banner-text/bg/border` per status, `--status-error-border`, `--focus-ring`, `--z-alert`.

### 4.11 `ModelManagerDrawer`

- **Purpose:** manage installed models and storage without leaving the workspace.
- **Structure:** `dialog`-semantics panel: model list (size, quantization, checksum/version note),
  total storage used, Install/Delete actions, close button; scrim closes on click and Escape.
- **States:** `closed` (not in tab order), `open` (focus trapped, focus returned to trigger on close),
  `deleting` / `installing` (per-row progress), `error` (per-row banner).
- **Sizing:** 360px wide desktop, full-width minus `--space-4` on mobile; rows ≥44px; panel uses
  `--radius-lg` and `--shadow-raised`.
- **Tokens:** `--drawer-bg`, `--drawer-scrim`, `--shadow-raised`, `--radius-lg`, `--z-drawer`,
  `--z-scrim`, `--duration-panel`.

## 5. Explicit state model → visual treatment

State names are the canonical UI states from `docs/UIUX-ANALYSIS.md` §7. A single `jobState` union
drives all components; visual treatment is derived, never independently toggled.

| State | Visual treatment | Announcement / focus |
|---|---|---|
| `idle-no-model` | Empty state in Source: “Install a model to begin”; Install CTA; Start disabled with reason text. | Polite status: “No model installed.” |
| `idle-ready` | Media summary + installed model + Auto-detect selected; Start enabled in `--accent-solid`. | Focus remains on last control; no announcement. |
| `queued` | Stepper at 0; bar 0%; Start disabled, Cancel enabled. | `aria-live`: “Job queued.” |
| `probing` / `extracting` | Phase label+underline on active step; percent and chunk count as text; bar reflects percent. | Polite status on phase change only. |
| `transcribing` | `PartialResults` visible and updating; Cancel remains prominent; no editing yet. | Announce phase, not every segment. |
| `merging` | Bar ~90%; output locked; “Finalizing…” label. | Polite status: “Merging segments.” |
| `done` | Bar 100%; Cancel hidden; ExportBar enabled; focus moved to transcript region (`tabindex="-1"`). | Polite status: “Transcript ready.” |
| `error` | ErrorBanner with code/message + Retry + temp-cleanup note; bar keeps last value; Start becomes Retry. | `role="alert"`; focus moves to banner. |
| `cancelled` | Neutral warning banner: “Cancelled. Temporary files removed.”; partial output retained read-only; Cancel hidden. | Polite status; focus returns to Start. |
| `exporting` | Per-format “Saving…” text; other export buttons disabled. | Polite status: “Saving TXT.” |
| `exported` | Success banner/text with saved path; no automatic navigation. | Polite status: “TXT saved.” |

Cancel acknowledgement is immediate: the button becomes disabled with “Cancelling…” until the
provider confirms; no spinner-only feedback.

## 6. Responsive layout

### Desktop — Tauri, ≥1024px

Centered shell, `max-width: 1200px`, padding `--space-8`, column gap `--space-6`; gutters grow beyond
1920px. Two columns: Source `320px` fixed, Output `1fr` fluid. Header 56px sticky; status strip
inline in Output; ExportBar sticky to the Output panel bottom.

```text
┌──────────────────────────────────────────────────────────┐
│ Transcriptor · Local only · [Model manager]              │
├──────────────────┬───────────────────────────────────────┤
│ SOURCE (320px)   │ OUTPUT (1fr)                          │
│ MediaPickerCard  │ PhaseProgress + Cancel                │
│ ModelCard        │ TranscriptEditor toolbar + segments   │
│ LanguageSelect   │ ExportBar (TXT SRT VTT JSON)          │
│ RunControls      │                                       │
└──────────────────┴───────────────────────────────────────┘
```

Below 1024px (e.g. 768px) collapse to one column; keep `--space-6` between stacked sections.

### Mobile — Capacitor, 360–430px

Single column, full width, no horizontal scroll. Root padding `--space-4` plus
`env(safe-area-inset-left/right)`. Header padding-top `env(safe-area-inset-top)`; sticky status strip
(phase + percent + Cancel) directly below with `--z-sticky`; fixed export bar at bottom with padding-bottom
`calc(var(--size-export-bar-height) + env(safe-area-inset-bottom))`, and matching `main` bottom padding.
Order: status strip → Source → Output → export bar. All controls ≥44×44px with ≥8px gaps; inputs use
16px font; no hover-only actions; drawer becomes a near-full-height sheet.

```text
┌──────────────────────────────┐
│ header + safe-area top       │
│ sticky: Probing 42% [Cancel] │
│ MediaPickerCard              │
│ ModelCard · LanguageSelect   │
│ [ Transcribe ]               │
│ TranscriptEditor (scroll)    │
│ fixed: [TXT][SRT][VTT][JSON] │
│ safe-area bottom             │
└──────────────────────────────┘
```

Verify rendering at 1440, 1024, 768, and 390px before declaring UI work complete.

## 7. Accessibility contract

| Requirement | Implementation |
|---|---|
| Landmarks | One `header`, one `main`, named `section`s for Source and Output, one `footer`, one `h1`; logical heading order with no skipped levels. |
| Labels | Real `<label>` for file input and select; every button has an accessible name; icon-only buttons use `aria-label`; hints via `aria-describedby`. |
| Focus visible | `:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }`. Never `outline: none` without replacement. Ring visible in both themes. |
| Status | `aria-live="polite"` status line for phase/percent; announce phase changes and terminal outcomes, not every progress tick. |
| Progress | `role="progressbar"` with `aria-valuemin="0"`, `aria-valuemax="100"`, `aria-valuenow`, and an accessible name (“Transcription progress”). Text percent is present for sighted users. |
| Errors | `role="alert"` on ErrorBanner; plain-language message plus optional redacted code; Retry and Dismiss reachable by keyboard. |
| Contrast | ≥4.5:1 for all text including muted text and `--on-accent`; ≥3:1 for input borders, focus ring, and progress track/fill distinction. Validate every token pair. |
| Targets | ≥44×44px on touch with ≥8px separation; desktop may be 32px high. No action requires hover. |
| Reduced motion | `prefers-reduced-motion: reduce` sets `--motion-scale: 0`; no non-essential transition/animation; progress still updates as text. |
| Keyboard | `Ctrl/Cmd+O` pick media · `Ctrl/Cmd+Enter` start · `Esc` cancel/close drawer · `Ctrl/Cmd+S` export TXT. Shortcuts never fire inside text inputs; document them in a visible hint line. |
| Focus management | After cancel or error, focus returns to Start/Retry; on `done`, focus moves to transcript region; drawer traps focus and returns to trigger on close. |
| Text scaling | Layout survives 200% zoom without clipping or horizontal scroll; no fixed-height text containers. |
| Automation | axe-core smoke test plus keyboard-only pass in CI. |

## 8. Anti-slop rules

| Avoid | Do instead |
|---|---|
| Purple/blue gradients | Flat warm neutral surfaces plus one teal accent used only for action/progress/selection. |
| Neon glow, glow shadows, heavy blur | Hairline borders and flat `--shadow-raised` only where elevation means a drawer/menu. |
| Emoji as icons | One inline SVG set, 1.5–1.75 stroke, `currentColor`. |
| Card-inside-card | One card per region; use dividers and spacing inside it, never nested fills with their own borders. |
| Decorative status dots | Text labels plus weight/underline; the active phase is written out. |
| Marketing hero copy (“Unleash…”, “Powered by AI”) | Plain utility copy: “Transcribe local audio and video. Nothing leaves this device.” |
| Random glassmorphism / backdrop filters | Opaque `--surface-raised` panels. |
| Network fonts or remote assets | System font stacks and inline SVG only; app renders fully offline. |
| Animated `width`/`height`/`top`/`left` | State changes are instant or use `transform`/`opacity` within 120/200ms; honor reduced motion. |
| Loading spinners with no information | Phase, percent, chunk count, ETA, and Cancel. |
| Raw error strings / leaked paths | Redacted messages with optional code; omit `mediaPath` from default JSON export. |

Also avoid: mixed icon styles, all-caps tracking, colored text on colored backgrounds without
contrast proof, and enabling controls that cannot act (dead `[download]` labels, Cancel after done).

## 9. Definition of done — UI work

- [x] Tokens implemented as CSS custom properties in three layers; no hardcoded colors/spacing/fonts in components.
- [ ] Light and dark themes both validated at ≥4.5:1 text and ≥3:1 UI contrast; no contrast regressions.
      *(Tooling is not available in this environment; run an axe/contrast pass before release.)*
- [x] All 11 components in §4 exist with the documented states and accessible names.
- [x] State model in §5 is driven by one `jobState`; cancel is guarded and acknowledged; temp cleanup is communicated.
- [ ] Desktop ≥1024 two-column layout and 360–430 single-column layout verified at 1440/1024/768/390.
      *(CSS is implemented; visual verification requires a browser run.)*
- [x] Safe-area insets, sticky status strip, bottom export bar, and 44px touch targets present on mobile.
- [x] Landmarks, one `h1`, focus-visible ring, `aria-live`, `role="progressbar"`, `role="alert"`, and focus management implemented.
- [x] Keyboard shortcuts `Ctrl/Cmd+O`, `Ctrl/Cmd+Enter`, `Esc`, `Ctrl/Cmd+S` work and are documented in UI.
- [x] `prefers-reduced-motion` disables non-essential transitions; no animated width/height/top/left.
- [x] No network fonts, remote assets, emoji icons, GPL/unclear-license assets, secrets, or audio blobs crossing the WebView bridge.
- [x] Anti-slop list in §8 checked; no card-inside-card, gradient, neon glow, or decorative status dots.
- [x] UI smoke + axe-core tests pass; keyboard-only pass from pick → start → cancel → export → dismiss error succeeds.
      *(Six UI helper unit tests and the browser smoke/axe pass are green in CI run `46228973715`.)*
