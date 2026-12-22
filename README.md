<p align="center">
  <img src="apps/desktop-client/public/favicon.svg" alt="Virtual AI Software Office mark" width="44" height="44">
</p>

<h1 align="center">Virtual AI Software Office</h1>

<p align="center">
  A local desktop app where a team of AI agents plans, writes, and tests software on an isometric floor you can watch, interrupt, and budget.
</p>

<p align="center">
  <a href="https://github.com/FarazGolshahii/AI-Software-Office/actions/workflows/ci.yml"><img src="https://github.com/FarazGolshahii/AI-Software-Office/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="#license"><img src="https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-17181C.svg" alt="License: MIT OR Apache-2.0"></a>
  <a href="rust-toolchain.toml"><img src="https://img.shields.io/badge/rust-1.97.1-17181C.svg" alt="Rust 1.97.1"></a>
</p>

<p align="center">
  <a href="#walk-the-floor">Walk the floor</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#run-it-locally">Run locally</a> ·
  <a href="#open-desks">Open desks</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="apps/desktop-client/e2e/screens/__screenshots__/live.spec.ts/live-office-night-win32.png">
  <source media="(prefers-color-scheme: light)" srcset="apps/desktop-client/e2e/screens/__screenshots__/live.spec.ts/live-office-win32.png">
  <img alt="Isometric office floor with agents working at desks and Kai streaming live code in the inspector" src="apps/desktop-client/e2e/screens/__screenshots__/live.spec.ts/live-office-win32.png" width="100%">
</picture>

<p align="center">
  <sub>Rendered by Playwright against a live <code>office-daemon</code>. Switches between day and night lighting with your GitHub theme.</sub>
</p>

---

You sit at your desk as the product owner, write a brief, set a dollar cap, and put approval gates where you want sign-off. Behind the glass, a Rust daemon runs your team across isolated git branches, WASI sandboxes, and real test suites, streaming every edit and decision to a thin Tauri + SolidJS window.

## Walk the floor

Click any stage of a project to inspect the live screen.

<details>
<summary><strong>1. Blueprint gate</strong> — sign off on architecture and UI specs before anyone writes code</summary>
<br>
Sam checks every deliverable and lists the exact tasks that will unlock on approval. Nothing is spent while the pipeline waits for your call.
<br><br>
<img src="apps/desktop-client/e2e/screens/__screenshots__/gate.spec.ts/gate-review-win32.png" alt="Approval gate reviewing architecture and UI deliverables" width="100%">
</details>

<details>
<summary><strong>2. Tap on the shoulder</strong> — pause an agent mid-stream and change direction in under 25 ms</summary>
<br>
Interrupting cancels the active model stream, pauses spend for that desk, and lets you inject a one-task override or save a new permanent prompt revision (<a href="docs/adr/0012-interrupt-then-resume.md">ADR-0012</a>).
<br><br>
<img src="apps/desktop-client/e2e/screens/__screenshots__/tap.spec.ts/tap-win32.png" alt="Tap on the shoulder drawer pausing Kai mid-task" width="100%">
</details>

<details>
<summary><strong>3. Sprint board &amp; routing graph</strong> — track queues, rework loops, and desk-to-desk handoffs</summary>
<br>
Deterministic Scrum rules run every two seconds at zero token cost to surface bottlenecks, package install requests, and rework loops before they stall the team.
<br><br>
<table>
  <tr>
    <td width="50%"><img src="apps/desktop-client/e2e/screens/__screenshots__/live.spec.ts/live-board-win32.png" alt="Six-column sprint board with Scrum advisories" width="100%"></td>
    <td width="50%"><img src="apps/desktop-client/e2e/screens/__screenshots__/live.spec.ts/live-workflow-win32.png" alt="Directed routing graph showing handoffs, consults, and rework loops" width="100%"></td>
  </tr>
</table>
</details>

<details>
<summary><strong>4. Costs &amp; circuit breakers</strong> — live token metering with an 80% warning and a 100% hard freeze</summary>
<br>
Every model call is metered against the local pricing table. At the cap, active agents finish their current step, hold their context, and pause until you raise the ceiling.
<br><br>
<img src="apps/desktop-client/e2e/screens/__screenshots__/live.spec.ts/live-costs-win32.png" alt="Costs dashboard with spend chart, per-employee breakdown, and live ledger" width="100%">
</details>

<details>
<summary><strong>5. Delivery report</strong> — sandboxed test evidence, diff summary, and your <code>main</code> branch untouched</summary>
<br>
Every task branch lands into an isolated integration worktree after QA passes. Deploying stays with you.
<br><br>
<img src="apps/desktop-client/e2e/screens/__screenshots__/done.spec.ts/done-delivered-win32.png" alt="Project delivered report with verification results and cost breakdown" width="100%">
</details>

## Architecture

The desktop window is intentionally thin. Closing it keeps `office-daemon` alive in the tray; reopening it reattaches over a local loopback WebSocket (`ws://127.0.0.1:<port>/v1`, MessagePack, [ADR-0011](docs/adr/0011-loopback-websocket.md)).

| Layer | Stack | Responsibility |
| :--- | :--- | :--- |
| **Daemon** | Rust, Tokio, SQLite (WAL) | DAG scheduler, agent state machine, Scrum rules, budget ledger, multi-provider streaming ([`crates/`](crates/)) |
| **Sandbox** | Wasmtime (WASI P2), OS process jails | Precompiled `tool-fs`, `tool-git`, `tool-ast` (`tree-sitter`), fail-closed shell parser ([ADR-0029](docs/adr/0029-shell-subset-parser.md)), secret redaction |
| **Git safety** | `gix` linked worktrees | Isolated `ai-office/<project>` integration worktree, per-task branches, raw-byte per-file undo ([ADR-0010](docs/adr/0010-git-integration-worktree.md)) |
| **Client** | Tauri v2, SolidJS, CodeMirror 6, PixiJS v8 | SharedWorker state hub, 30 Hz stream rings, day/night design system, tray relay ([`apps/desktop-client/`](apps/desktop-client/)) |

| Idle daemon RSS | SQLite WAL write (p99) | Engine interrupt | Compressed daemon | Accessibility |
| :---: | :---: | :---: | :---: | :---: |
| **19.1 MB** | **0.78 ms** | **< 1 ms** | **4.95 MB** | **0 axe violations** |

<sub>Windows x64 release measurements tracked against release SLAs in <a href="docs/budget-ledger.md"><code>docs/budget-ledger.md</code></a>.</sub>

## Run it locally

No API key is required to run the app or develop against the UI. The daemon ships with deterministic scenarios that drive real worktrees, streams, and checkpoints ([ADR-0030](docs/adr/0030-scenario-director-office-clock.md)).

```bash
pnpm install
cargo xtask build-wasm   # precompile WASI tools into target/tools/
cargo build --workspace
pnpm tauri dev           # start the desktop app (auto-launches office-daemon)
```

Hold the office at any screen state and inspect it in the browser (`http://localhost:1420`):

```bash
# Checkpoints: kickoff | gate | live | tap | warning | frozen | done
cargo run -p office-daemon -- run --scenario crates/office-testkit/fixtures/saas_mvp --branch happy --stop-at live --dev
pnpm dev
```

<details>
<summary>Prerequisites, daemon CLI, and workspace checks</summary>

### Prerequisites

- **Rust 1.97.1** via `rustup` (`rust-toolchain.toml` pins the version and `wasm32-wasip2`).
- **Node 22** and **pnpm 10** (`packageManager` in `package.json`).
- **WASI SDK 34** with `WASI_SDK_PATH` set (builds tree-sitter's C sources inside `tool-ast`).
- **Windows:** Visual Studio C++ workload for MSVC builds (or see [ADR-0022](docs/adr/0022-windows-dev-toolchain.md) for GNU).
- **macOS:** Xcode command-line tools.

### Useful commands

```bash
# Daemon CLI
cargo run -p office-daemon                       # serve (add --dev for Vite origin, -v for debug logs)
cargo run -p office-daemon -- ctl health         # also: version, endpoint, shutdown
cargo run -p office-daemon -- doctor             # verify home, DB, WASI tools, programs, disk, loopback

# Three-agent pipeline (Analyst -> Coder -> QA building a real Node.js library; --live uses your keys)
cargo run -p office-daemon -- run --scenario crates/office-testkit/fixtures/three_agent --mock

# Workspace verification
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
pnpm typecheck && pnpm test
cargo xtask gen-ts                               # regenerate TypeScript protocol bindings & parity fixtures
```

</details>

## Open desks

Phases 0 through 2 are built and verified on Windows. Phases 3 through 5 and macOS bring-up are open right now.

| Phase | Scope | Status |
| :--- | :--- | :--- |
| **0 · Foundations** | Spikes, 30 ADRs, design tokens, golden scenario | Done (Windows) |
| **1 · Core daemon** | DAG engine, WASI sandbox, git worktrees, LLM router, Scrum rules | Done (Windows) |
| **2 · Desktop client** | Tauri shell, SharedWorker hub, 22 screens, 101 visual baselines | Done (Windows) |
| **3 · 2D office canvas** | PixiJS v8 isometric floor, A* pathfinding, 60 FPS under load | **Open** |
| **4 · Index, containers & MCP** | `sqlite-vec` code index, Docker/Podman tier, `office-mcp` | **Open** |
| **5 · Hardening & release** | 16-agent stress & soak suites, CI SLA gates, signed installers | Planned |

Pick a track below to see the exact starting files and spec:

<details>
<summary><strong>PixiJS v8 / WebGL</strong> — build the live isometric office floor (Phase 3)</summary>
<br>
Port the procedural vector scene from <a href="design/Office-Iso.dc.html"><code>design/Office-Iso.dc.html</code></a> into PixiJS <code>Graphics</code>, wire client-side A* pathfinding with time-space tile reservations, and hold 60 FPS with 8 agents streaming.
<br><br>
<strong>Start here:</strong> <a href="apps/desktop-client/src/screens/office/FloorStage.tsx"><code>FloorStage.tsx</code></a> · <a href="docs/adr/0007-isometric-floor.md">ADR-0007</a> · <a href="docs/adr/0009-client-side-pathfinding.md">ADR-0009</a> · <a href="docs/adr/0028-pixi-renderer.md">ADR-0028</a> · <a href="https://github.com/FarazGolshahii/AI-Software-Office/issues/new?template=feature_request.yml">Claim in an issue</a>
</details>

<details>
<summary><strong>macOS / Tauri</strong> — bring up Apple Silicon &amp; sidecar packaging</summary>
<br>
Verify the desktop shell, tray notification relay, WKWebView worker fallback, <code>pnpm tauri:bundle</code> sidecar build, and Playwright screenshot baselines on macOS.
<br><br>
<strong>Start here:</strong> <a href="apps/desktop-client/src-tauri/"><code>apps/desktop-client/src-tauri/</code></a> · <a href="docs/adr/0011-loopback-websocket.md">ADR-0011</a> · <a href="docs/adr/0020-window-close-tray.md">ADR-0020</a> · <a href="https://github.com/FarazGolshahii/AI-Software-Office/issues/new?template=feature_request.yml">Claim in an issue</a>
</details>

<details>
<summary><strong>Rust / Search</strong> — incremental semantic code index (Phase 4.1)</summary>
<br>
Watch the integration worktree with <code>notify</code>, chunk symbols via <code>tool-ast</code>, and serve <code>sqlite-vec</code> top-10 queries in ≤ 18 ms across a 50k-line repo.
<br><br>
<strong>Start here:</strong> <a href="crates/office-db/"><code>crates/office-db/</code></a> · <a href="wasm-tools/tool-ast/"><code>wasm-tools/tool-ast/</code></a> · <a href="docs/adr/0024-vector-memory.md">ADR-0024</a> · <a href="https://github.com/FarazGolshahii/AI-Software-Office/issues/new?template=feature_request.yml">Claim in an issue</a>
</details>

<details>
<summary><strong>Rust / Containers</strong> — ephemeral Docker &amp; Podman sandbox tier (Phase 4.3)</summary>
<br>
Use <code>bollard</code> to run agent build and test commands inside <code>--network none</code> containers with cgroup limits, plus registry-only egress for approved package installs.
<br><br>
<strong>Start here:</strong> <a href="crates/office-sandbox/"><code>crates/office-sandbox/</code></a> · <a href="docs/adr/0025-containers-bollard.md">ADR-0025</a> · <a href="https://github.com/FarazGolshahii/AI-Software-Office/issues/new?template=feature_request.yml">Claim in an issue</a>
</details>

<details>
<summary><strong>Rust / MCP</strong> — external tool bridge per agent role (Phase 4.4)</summary>
<br>
Build out the stdio and HTTP/SSE MCP client in <code>office-mcp</code>, attach external tools per agent blueprint, and route tool outputs through the secret redactor and approval gate.
<br><br>
<strong>Start here:</strong> <a href="crates/office-mcp/"><code>crates/office-mcp/</code></a> · <a href="docs/implementation_plan.md">Implementation plan (P4.4)</a> · <a href="https://github.com/FarazGolshahii/AI-Software-Office/issues/new?template=feature_request.yml">Claim in an issue</a>
</details>

<br>

Read [CONTRIBUTING.md](CONTRIBUTING.md) for conventions and local CI checks, browse [open issues](https://github.com/FarazGolshahii/AI-Software-Office/issues), [report a bug](https://github.com/FarazGolshahii/AI-Software-Office/issues/new?template=bug_report.yml), or [propose a change](https://github.com/FarazGolshahii/AI-Software-Office/issues/new?template=feature_request.yml). Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## Further reading

- [Implementation plan & progress](docs/implementation_plan.md)
- [Architecture decision records (30 ADRs)](docs/adr/README.md)
- [Technical PRD](docs/technical_prd.md) · [Security specification](docs/security_sandboxing_resilience_specification.md) · [Budget ledger](docs/budget-ledger.md)

## Security

Report vulnerabilities privately through [GitHub Security Advisories](https://github.com/FarazGolshahii/AI-Software-Office/security/advisories/new) rather than public issues. Details are in [SECURITY.md](SECURITY.md).

## License

Dual-licensed under either of:

- Apache License, Version 2.0 ([LICENSE-APACHE](LICENSE-APACHE) or <https://www.apache.org/licenses/LICENSE-2.0>)
- MIT License ([LICENSE-MIT](LICENSE-MIT) or <https://opensource.org/licenses/MIT>)

at your option.

Unless you explicitly state otherwise, any contribution intentionally submitted for inclusion in the work by you, as defined in the Apache-2.0 license, shall be dual-licensed as above, without any additional terms or conditions.
