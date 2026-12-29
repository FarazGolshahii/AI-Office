# Changelog

All notable changes to **AI Office (`office-core`)** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added — Open-Source Launch & Contributor Readiness
- Repository documentation: `ARCHITECTURE.md`, `ROADMAP.md`, `CHANGELOG.md`, `GOVERNANCE.md`, and an upgraded `README.md` with live day/night screenshots.
- Automated PR validation (`pr-validation.yml`): Conventional Commit PR title checks, PR hygiene guardrails, read-only `design/` protection, and LF line-ending checks.
- Automated PR triage (`pr-triage.yml`): path-based area labels, PR size labels, and first-time contributor welcome messages.
- Security & supply-chain pipelines (`security.yml`, `codeql.yml`, `deny.toml`): Gitleaks secret scanning, `cargo-deny` advisory/license checks, `pnpm audit`, and CodeQL static analysis for TypeScript/JavaScript.
- Upgraded `ci.yml`: added `wasm-tools` format & clippy checks, Playwright DS/axe accessibility suite, `TC-UI-01` telemetry reporting, and a unified `CI Gate` check.
- Structured GitHub labels, milestones (Phases 3–5), RFC/ADR issue template, release notes categorization (`.github/release.yml`), and Phase 3 contributor issues.

### Added — Phase 3 (2D Office Canvas)
- The live office floor on the Office screen: a PixiJS v8 canvas in the look of the `Office-Iso` artboard, by day and at night, drawn from baked pictures and only when something changes ([ADR-0031](docs/adr/0031-canvas-runtime.md)).
- People who sit, work, wait and walk: handoffs, approvals and escalations are walks to a colleague or to your desk, planned around desks and each other so that no two ever share a tile ([ADR-0032](docs/adr/0032-walks.md)).
- Names, places, "+ Hire" chips, questions and dotted waiting links as real HTML over the canvas: keyboard, screen readers and reduced motion work with them, and names and places work without WebGL, too.
- Zoom, pan and fit with mouse, trackpad, touch and buttons; new desks and wings that open while people walk on.
- A plan of the office from above (the `Floor` artboard), one button away; the choice is kept for the next start.
- `/__ds/floor`, a page of development builds that shows the floor on its own, and the `TC-UI-02` benchmark (frame rate, collisions, leaks) as `pnpm --filter desktop-client test:tc-ui-02` and as a step of `ci.yml`.

### Changed — Phase 3
- The SVG placeholder of the floor (`FloorStage`) is gone.
- The code view follows the newest line in the update that brings it, draws only the lines around it, and has them laid out before the frame that shows them. Whoever has scrolled up keeps their place.

### Added — Phase 2 (Thin Client & Scrum HUD)
- Tauri v2 desktop shell with detached sidecar daemon spawn/attach, system tray, notification relay ([ADR-0020](docs/adr/0020-window-close-tray.md)), and strict CSP ([ADR-0027](docs/adr/0027-client-csp.md)).
- SharedWorker data layer with dedicated-Worker/in-page fallbacks, MessagePack decoding, reconnect with backoff, 5,000-line rings per agent/stream, and 30 Hz flushing.
- SolidJS app shell, hash routes, focus-trapped overlays/drawers, day/night/system theme switching, reduced-motion support, and all 22 screens driven by live daemon state.
- Late-joining stream tails so pages opening mid-run display recent code/reasoning and document readers immediately.
- 7 new daemon query commands (50 commands, 34 events total).
- Design-system gallery (`/__ds`), 101 approved Playwright visual & WCAG axe baselines (346 web tests passing), and `TC-UI-01` main-thread isolation harness (< 16 ms tasks verified in Chrome).

### Added — Phase 1 (Core Daemon & DAG Engine)
- `office-protocol`: wire types, events, commands, envelope, error codes, `ts-rs` bindings, and Rust ↔ TypeScript parity fixtures.
- `office-db`: SQLite WAL schema v1, single writer thread, reader pool, event log (0.76–0.80 ms write p99 in release build).
- `office-daemon`: single-instance lock, loopback WebSocket with Origin + token auth ([ADR-0011](docs/adr/0011-loopback-websocket.md)), 500-event replay ring, 16 ms coalescer, control channel, redacting logs, `serve | run | ctl | doctor` CLI.
- `office-llm`: streaming OpenAI-compatible (OpenRouter), Anthropic (prompt caching breakpoints), and Ollama adapters, backoff/fallback, pricing table, OS keyring integration.
- `office-sandbox` & `wasm-tools`: runtime-only Wasmtime host ([ADR-0023](docs/adr/0023-wasmtime-runtime-only.md)), precompiled `tool-fs`, `tool-git`, and `tool-ast` (tree-sitter, 8 grammars), fail-closed shell-subset parser ([ADR-0029](docs/adr/0029-shell-subset-parser.md)), streaming redaction, Tier 3 process jail ([ADR-0026](docs/adr/0026-process-jail.md)).
- Git safety via isolated integration worktree and raw-byte turn snapshots ([ADR-0010](docs/adr/0010-git-integration-worktree.md)).
- `office-engine`, `office-scrum`, and `FloorLayout` model with guarded DAG transitions, file leases, `$PREVIOUS_SENDER` routing, Tap-on-Shoulder interrupt/resume, budget circuit breakers, crash recovery, and starter role templates.
- Deterministic exit harnesses (`saas_mvp` golden scenario + `three_agent` pipeline); size-optimised daemon at **4.95 MB compressed** and **18.9–20.1 MB idle RSS**.

### Added — Phase 0 (Foundations & De-Risking)
- Monorepo bootstrap (Rust workspace, `wasm-tools/`, `xtask/`, `apps/desktop-client/`), CI skeleton, 7 technical spikes on Windows ([`docs/spikes.md`](docs/spikes.md)), exported design canvas (34 artboards), self-hosted fonts, tokens, generated icon registry, and 30 ADRs.
