## Summary

<!-- What does this change do, and why? Link the issue it resolves (e.g., "Closes #12"). -->

## Area & Phase

<!-- Check all that apply -->
- [ ] Phase 3 — Canvas (`apps/desktop-client/src/office-canvas/`)
- [ ] Desktop Client UI / Tauri shell (`apps/desktop-client/`)
- [ ] Rust Daemon / Engine / Scrum / LLM (`crates/`)
- [ ] Sandbox / WASI tools (`crates/office-sandbox/`, `wasm-tools/`)
- [ ] Protocol / DB (`crates/office-protocol/`, `crates/office-db/`)
- [ ] Docs / ADRs / CI / Tooling

## QA / Test Case IDs (if applicable)

<!-- e.g., TC-UI-02, TC-WIRE-01, SEC-CMD-03, or "N/A" -->

## Screenshots / Recordings (UI or canvas changes)

<!-- Attach before/after screenshots or a short clip for visual changes (day & night if relevant). -->

## How it was tested

<!-- Exact commands, scenarios, and platforms (Windows, macOS) you ran. -->

## Checklist

- [ ] PR title follows [Conventional Commits](CONTRIBUTING.md#commits-and-pull-requests) (e.g., `feat(canvas): add camera zoom and pan`)
- [ ] Linked issue included (`Closes #<number>`) for `feat` / `fix` PRs
- [ ] Rust changes: `cargo fmt --all --check`, `cargo clippy --workspace --all-targets -- -D warnings`, and `cargo test --workspace` pass (plus `wasm-tools` if touched)
- [ ] Client changes: `pnpm typecheck`, `pnpm test`, and `pnpm build:web` pass (plus `test:ui --project ds` for UI/DS/canvas changes)
- [ ] Generated files regenerated, not edited by hand (`cargo xtask gen-ts`, `cargo xtask extract-icons`)
- [ ] Read-only `design/` files untouched (unless authorized re-export with `design-export` label)
- [ ] Architecture or dependency version changes updated in `docs/adr/` (including `ADR-0001` for dependency bumps)
- [ ] `docs/implementation_plan.md` Progress and `docs/budget-ledger.md` updated where affected
- [ ] No secrets, API keys, or personal data in code, fixtures, or logs
