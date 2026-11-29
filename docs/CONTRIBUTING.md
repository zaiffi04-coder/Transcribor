# Contributing

## Principles

- Keep the core **free, local, no-API**.
- Do not copy GPL/reference code. Implement clean-room.
- Prefer small, testable changes.

## Repo layout

- `apps/desktop` - Tauri v2 desktop app.
- `apps/mobile` - Capacitor Android app.
- `packages/core` - shared domain logic/formatters.
- `packages/ui` - shared React UI.
- `docs` - architecture/plan/rules.

## Branch/commit style

- Branch: `feat/...`, `fix/...`, `docs/...`, `chore/...`
- Commit messages: imperative, scoped when useful, e.g. `core: add srt formatter`.

## Development checklist

- [ ] Types pass (TS/Rust/Kotlin as applicable).
- [ ] Tests added/updated for logic changes.
- [ ] No secrets, no API keys, no transcript logging.
- [ ] Temp files cleaned up on cancel/failure.
- [ ] Docs updated for behavior/architecture changes.

## Testing

```bash
# all fast checks (what ci.yml runs)
npm run test:core
npm run typecheck
npm run build

# desktop
npm run dev:desktop
npm run tauri:build -- --bundles nsis
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml

# mobile
npm run dev:mobile
npm run build:mobile
npm run cap:sync
```

## Adding dependencies

- Check license compatibility (avoid GPL in core unless project license decision allows).
- Pin versions.
- Add to THIRD_PARTY_NOTICES when required.
- Prefer dependencies with active maintenance and clear security posture.
