<div align="center">

# Virtual AI Software Office (`office-core`)

**Watch, steer, and budget a team of AI software engineers building real code on a live 2D office floor.**

Local-first desktop app powered by a **Rust daemon**, **Wasmtime (WASI P2) sandbox**, **Tauri v2**, **SolidJS**, and **PixiJS v8**.

[![CI](https://github.com/FarazGolshahii/AI-Software-Office/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/FarazGolshahii/AI-Software-Office/actions/workflows/ci.yml)
[![Security](https://github.com/FarazGolshahii/AI-Software-Office/actions/workflows/security.yml/badge.svg?branch=main)](https://github.com/FarazGolshahii/AI-Software-Office/actions/workflows/security.yml)
[![License: MIT OR Apache-2.0](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg)](#license)
[![Rust 1.97.1](https://img.shields.io/badge/rust-1.97.1-orange.svg)](rust-toolchain.toml)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB?logo=tauri&logoColor=white)](apps/desktop-client/src-tauri)
[![Good First Issues](https://img.shields.io/github/issues/FarazGolshahii/AI-Software-Office/good%20first%20issue?color=7057ff&label=good%20first%20issues)](https://github.com/FarazGolshahii/AI-Software-Office/issues?q=is%3Aopen+is%3Aissue+label%3A%22good+first+issue%22)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)
[![Discussions](https://img.shields.io/github/discussions/FarazGolshahii/AI-Software-Office)](https://github.com/FarazGolshahii/AI-Software-Office/discussions)

[Features](#why-virtual-ai-software-office) · [Screenshots](#screenshots) · [Roadmap](#roadmap--open-for-contributors) · [Quickstart](#quickstart) · [Architecture](ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md)

</div>

---

## Screenshots

Every screenshot below is captured directly by our Playwright suite against a real running `office-daemon` playing the deterministic golden scenario (*Task Management SaaS MVP*).

| Day lighting (`Main`) | Night lighting (`Main-Night`) |
| :---: | :---: |
| ![Office floor in day lighting](apps/desktop-client/e2e/screens/__screenshots__/live.spec.ts/live-office-win32.png) | ![Office floor in night lighting](apps/desktop-client/e2e/screens/__screenshots__/live.spec.ts/live-office-night-win32.png) |

<details>
<summary><strong>Explore more screens</strong> — Desk Inspector, Sprint Board, Workflow Graph, Costs & Delivery Report</summary>

| Desk Inspector (live code stream) | Sprint Board (6 columns) |
| :---: | :---: |
| ![Desk inspector streaming live code](apps/desktop-client/e2e/screens/__screenshots__/live.spec.ts/live-inspector-win32.png) | ![Six-column Sprint board](apps/desktop-client/e2e/screens/__screenshots__/live.spec.ts/live-board-win32.png) |

| Team Workflow Graph | Costs & Budget Breakers |
| :---: | :---: |
| ![Workflow graph of agent routing](apps/desktop-client/e2e/screens/__screenshots__/live.spec.ts/live-workflow-win32.png) | ![Costs page and budget chart](apps/desktop-client/e2e/screens/__screenshots__/live.spec.ts/live-costs-win32.png) |

| Project Delivered Report | Approval Gate |
| :---: | :---: |
| ![Delivery report with KPIs](apps/desktop-client/e2e/screens/__screenshots__/done.spec.ts/done-delivered-win32.png) | ![Blueprint approval gate](apps/desktop-client/e2e/screens/__screenshots__/gate.spec.ts/gate-review-win32.png) |

</details>

---

## Why Virtual AI Software Office?

Most AI coding tools hide multi-step work inside a single terminal scrollback. **Virtual AI Software Office** treats autonomous software engineering like a real, observable, budget-governed team running locally on your machine:

- **Local-first & private by default:** Your code, SQLite database, and git worktrees stay in `~/.virtual-office/` and your workspace. Provider API keys live in your OS keychain (`keyring`), never in SQLite or logs.
- **Defense-in-depth sandboxing:** File, AST (`tree-sitter`), and diff tools run inside **Wasmtime WASI Preview 2** components with host path policy, fuel limits, and memory caps. Shell commands pass a **fail-closed shell-subset parser** ([ADR-0029](docs/adr/0029-shell-subset-parser.md)), streaming secret redaction, and OS process jails (Windows Job Objects / POSIX `setsid` + `killpg`).
- **Git safety built in:** Agents collaborate inside an isolated **integration worktree** (`ai-office/<slug>`) with pre-turn raw-byte snapshots and exact per-file undo. Your `main` branch never moves ([ADR-0010](docs/adr/0010-git-integration-worktree.md)).
- **Live Tap-on-Shoulder (`< 25 ms`):** Pause any agent mid-stream, chat to redirect its plan, save the directive for this task or permanently as a prompt revision, and resume with zero lost context ([ADR-0012](docs/adr/0012-interrupt-then-resume.md)).
- **Budget circuit breakers:** Set project and daily spend caps. Soft warning fires at 80%; at 100%, every streaming agent freezes cleanly at a step boundary until you raise the cap.
- **Dynamic, role-agnostic teams:** Start with a template or hire custom roles (Security Auditor, DevOps, Tech Writer, …) via the 5-step wizard with live cycle detection (`ERR_CYCLIC_DEPENDENCY`), `$PREVIOUS_SENDER` rework routing, and non-blocking peer consultations.
- **Engineered for strict budgets:** **~19 MB** idle daemon RSS (target ≤ 22 MB), **0.78 ms** SQLite WAL write p99 (target ≤ 1.5 ms), **0.1–0.8 ms** engine interrupt latency, **< 16 ms** main-thread task budget during 8-agent token bursts (`TC-UI-01`), and a **60 FPS** PixiJS v8 floor target for Phase 3.

---

## Architecture at a Glance

```mermaid
flowchart LR
  subgraph Client["Desktop Client (Tauri v2 + SolidJS)"]
    UI["22 Screens & DS Components"]
    Canvas["PixiJS v8 Floor\n(Phase 3 · Open Now!)"]
    Worker["SharedWorker Data Layer\nMessagePack · 30 Hz flush"]
  end

  subgraph Daemon["office-daemon (Rust · ~19 MB RSS)"]
    WS["Loopback WS /v1\nToken + Origin Auth"]
    Engine["office-engine\nDAG · Leases · Routing · HITL"]
    Scrum["office-scrum\n2 s Rules · Zero Tokens"]
    LLM["office-llm\nOpenAI · Anthropic · Ollama"]
    DB["office-db\nSQLite WAL (0.78 ms p99)"]
    Sandbox["office-sandbox\nWasmtime WASI P2 · Git · Jail"]
  end

  UI <--> Worker
  Canvas <--> Worker
  Worker <-->|"ws://127.0.0.1:<port>/v1"| WS
  WS <--> Engine
  Engine <--> Scrum
  Engine <--> LLM
  Engine <--> DB
  Engine <--> Sandbox
```

See **[ARCHITECTURE.md](ARCHITECTURE.md)** for the full crate map, protocol flow, and Phase 3 canvas integration contract.

---

## Roadmap & Open for Contributors

Phases 0–2 are complete and tested on Windows. **We are actively welcoming contributors to build Phase 3 (the 2D Isometric PixiJS v8 Office Canvas) and help verify macOS!**

| Phase | Scope | Status | Milestone / Issues |
| :--- | :--- | :--- | :--- |
| **Phase 0** | Bootstrap, CI skeleton, 7 spikes, design tokens, 30 ADRs, golden scenario | **Done** (Windows; macOS spikes open) | [docs/spikes.md](docs/spikes.md) |
| **Phase 1** | Core daemon, protocol, SQLite WAL, LLM adapters, WASI sandbox, Git safety, DAG engine, Scrum rules, exit harness | **Done** (Windows; 294 Rust tests) | [Progress](docs/implementation_plan.md#progress) |
| **Phase 2** | Tauri v2 shell, SharedWorker data layer, all 22 screens, DS gallery, Playwright + axe baselines, `TC-UI-01` | **Done** (Windows; 346 web tests, 101 baselines) | [Progress](docs/implementation_plan.md#progress) |
| **Phase 3** | **2D Isometric Office Canvas (PixiJS v8)** — projection, camera, cached scene, avatars, A* pathfinding (`TC-UI-02`), wings, telemetry | **Open for contributors** | [Milestone 1](https://github.com/FarazGolshahii/AI-Software-Office/milestone/1) · [Good First Issues](https://github.com/FarazGolshahii/AI-Software-Office/issues?q=is%3Aopen+label%3A%22good+first+issue%22) |
| **Phase 4** | `sqlite-vec` code index, advanced Scrum pre-checks, Docker/Podman Tier 2 sandbox, `office-mcp` | Planned | [Milestone 2](https://github.com/FarazGolshahii/AI-Software-Office/milestone/2) |
| **Phase 5** | 16-agent war room, 24 h soak, chaos tests, SLA gates, signed `.msi` / `.dmg` (≤ 18 MB) | Planned | [Milestone 3](https://github.com/FarazGolshahii/AI-Software-Office/milestone/3) |

> **Want to make your first PR today?** Check out the issues labeled [`status:ready`](https://github.com/FarazGolshahii/AI-Software-Office/issues?q=is%3Aopen+label%3A%22status%3Aready%22) and [`good first issue`](https://github.com/FarazGolshahii/AI-Software-Office/issues?q=is%3Aopen+label%3A%22good+first+issue%22). Phase 3 canvas tasks only require **Node 22 + pnpm 10** — no WASI SDK needed!

Full details live in **[ROADMAP.md](ROADMAP.md)** and **[docs/implementation_plan.md](docs/implementation_plan.md)**.

---

## Quickstart

### Option A: Frontend / Phase 3 Fast-Start (no Rust or WASI SDK required)

Perfect for working on `apps/desktop-client/src/office-canvas/` or UI components:

```bash
# Prerequisites: Node 22 and pnpm 10
pnpm install
pnpm typecheck
pnpm test
pnpm dev          # opens the client at http://localhost:1420
```

You can also run the Design System gallery & WCAG accessibility suite without a daemon:

```bash
pnpm --filter desktop-client test:ui --project ds
```

### Option B: Full Stack (Rust Daemon + WASI Sandbox + Desktop App)

Prerequisites:
- **Rust** via rustup (`rust-toolchain.toml` pins `1.97.1` and `wasm32-wasip2`).
- **Node 22** and **pnpm 10** (Node also runs agents' test commands in engine/harness suites).
- **WASI SDK 34** with `WASI_SDK_PATH` pointing at it, to build `tool-ast` (tree-sitter's C sources; [Appendix C](docs/implementation_plan.md#appendix-c--day-1-commands-windows)).
- **Windows:** Visual Studio C++ workload (MSVC). Until then, see [ADR-0022](docs/adr/0022-windows-dev-toolchain.md).
- **macOS:** Xcode command-line tools.

```powershell
pnpm install
cargo xtask build-wasm   # precompile WASI tools into target/tools/
cargo build --workspace
pnpm tauri dev           # desktop window (auto-starts office-daemon)
```

### Run the daemon & golden scenarios

`office-daemon` owns the office state in `~/.virtual-office/` and serves clients over `ws://127.0.0.1:<port>/v1` ([ADR-0011](docs/adr/0011-loopback-websocket.md)).

```powershell
# Run the daemon directly
cargo run -p office-daemon                       # serve (default); --dev allows Vite origin, -v for debug logs
cargo run -p office-daemon -- ctl health         # also: version, endpoint, shutdown
cargo run -p office-daemon -- doctor             # check home, DB, tools, programs, disk and loopback

# Golden scenario (checks every Appendix D checkpoint on both happy and runaway branches)
cargo run -p office-daemon -- run --scenario crates/office-testkit/fixtures/saas_mvp

# Hold the office at a specific drawn state for UI development
# (kickoff | gate | live | tap | warning | frozen | done)
cargo run -p office-daemon -- run --scenario crates/office-testkit/fixtures/saas_mvp --branch happy --stop-at live --dev

# Analyst -> Coder -> QA building & testing a real Node.js library (scripted models; --live uses your keys)
cargo run -p office-daemon -- run --scenario crates/office-testkit/fixtures/three_agent --mock
```

---

## Verification & Quality Gates

Every pull request passes automated validation across:
- **PR Validation:** Conventional Commit titles, PR hygiene, read-only `design/` guard, LF line endings, auto-labeling.
- **CI (macOS + Windows):** `cargo fmt`, `cargo clippy -D warnings` (root + `wasm-tools`), full Rust test suite (core, wire, security penetration), Phase 1 exit harnesses, TS protocol parity, icon registry sync, `tsc`, `vitest`, web build, Playwright DS + `axe` a11y, and `TC-UI-01`.
- **Security:** `gitleaks` secret scanning, `cargo-deny` (RustSec advisories + license compliance), `pnpm audit`, and CodeQL (TypeScript/JS).

See [CONTRIBUTING.md](CONTRIBUTING.md#automated-validation-pipeline) for exact local commands.

---

## Documentation

| Document | What's inside |
| :--- | :--- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Codebase map, wire protocol, and Phase 3 canvas contract |
| [ROADMAP.md](ROADMAP.md) | Public roadmap across Phases 0–5 and how to propose ideas |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Fast-start setup, conventions, claiming issues, CI checks |
| [GOVERNANCE.md](GOVERNANCE.md) | Roles, review policy, ADR workflow, maintainer path |
| [CHANGELOG.md](CHANGELOG.md) | Release and milestone history |
| [docs/implementation_plan.md](docs/implementation_plan.md) | Step-by-step spec, design decisions, and live progress |
| [docs/adr/](docs/adr/README.md) | 30 Architecture Decision Records |
| [docs/budget-ledger.md](docs/budget-ledger.md) | Quantitative SLA budgets and measured numbers |
| [docs/security_sandboxing_resilience_specification.md](docs/security_sandboxing_resilience_specification.md) | Threat model, sandbox tiers, and security controls |
| [docs/comprehensive_qa_stress_testing_benchmark_plan.md](docs/comprehensive_qa_stress_testing_benchmark_plan.md) | 5-tier verification pyramid (`TC-*`, `SEC-*`, `CHAOS-*`) |

---

## Contributing & Community

Contributions of all sizes are welcome!
- Read **[CONTRIBUTING.md](CONTRIBUTING.md)** and our **[Code of Conduct](CODE_OF_CONDUCT.md)**.
- Browse **[open issues](https://github.com/FarazGolshahii/AI-Software-Office/issues)** — start with [`good first issue`](https://github.com/FarazGolshahii/AI-Software-Office/issues?q=is%3Aopen+label%3A%22good+first+issue%22) or [`help wanted`](https://github.com/FarazGolshahii/AI-Software-Office/issues?q=is%3Aopen+label%3A%22help+wanted%22).
- Ask questions, share ideas, or show off builds in **[GitHub Discussions](https://github.com/FarazGolshahii/AI-Software-Office/discussions)**.

If you find this project interesting, **please give it a star** to help other builders and contributors discover it!

## Security

Please report vulnerabilities **privately** via [GitHub Security Advisories](https://github.com/FarazGolshahii/AI-Software-Office/security/advisories/new), as described in [SECURITY.md](SECURITY.md) — never in a public issue.

## License

Dual-licensed under either of:

- Apache License, Version 2.0 ([LICENSE-APACHE](LICENSE-APACHE) or <https://www.apache.org/licenses/LICENSE-2.0>)
- MIT License ([LICENSE-MIT](LICENSE-MIT) or <https://opensource.org/licenses/MIT>)

at your option.

Unless you explicitly state otherwise, any contribution intentionally submitted for inclusion in the work by you, as defined in the Apache-2.0 license, shall be dual-licensed as above, without any additional terms or conditions.
