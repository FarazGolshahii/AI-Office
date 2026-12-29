# Architecture Overview

This guide gives contributors a clear map of **AI Office (`office-core`)** — how the daemon, sandbox, database, wire protocol, and desktop client fit together, and how the **office floor** (Phase 3) is built.

For authoritative specifications and decisions, see [`docs/technical_prd.md`](docs/technical_prd.md), [`docs/implementation_plan.md`](docs/implementation_plan.md), and the 32 ADRs in [`docs/adr/`](docs/adr/README.md).

---

## System Architecture

```mermaid
flowchart TB
  subgraph OS["User's Machine"]
    subgraph Client["apps/desktop-client (Tauri v2 + SolidJS)"]
      Tauri["src-tauri/\nSidecar launcher · Tray · Notifications · CSP"]
      UI["src/screens/ & src/components/\n22 screens · DS v1.0 tokens"]
      Canvas["src/office-canvas/ (Phase 3)\nPixiJS v8 · Projection · A* · DOM overlays"]
      Worker["src/workers/data.worker.ts\nSharedWorker · MsgPack · 5k-line rings · 30 Hz"]
    end

    subgraph Daemon["office-daemon (Rust)"]
      Control["Control Channel\noffice.sock / named pipe"]
      WS["Loopback WS /v1\nHello{token} + Origin allowlist"]
      Bus["Event Bus (broadcast)\n500-event replay · 16 ms coalescer"]
      Engine["office-engine\nDAG · Scheduler · Leases · FloorLayout"]
      Scrum["office-scrum\n2 s tick rules · Briefing · DECISION_LOG"]
      LLM["office-llm\nOpenAI-compat · Anthropic · Ollama"]
      Sandbox["office-sandbox\nWasmtime WASI P2 · Parser · Git · Jail"]
      MCP["office-mcp\n(Phase 4: stdio / HTTP-SSE)"]
      DB["office-db\nSQLite WAL · Writer thread · Read pool"]
    end

    Home["~/.virtual-office/\noffice.db · run/endpoint.json · logs/"]
    Workspace["Project Workspace\n.virtual-office/ worktree & index"]
  end

  Tauri <-->|"health / shutdown / endpoint"| Control
  Tauri --> UI
  UI <--> Worker
  Canvas <--> Worker
  Worker <-->|"ws://127.0.0.1:<port>/v1"| WS
  WS <--> Bus
  Bus <--> Engine
  Engine <--> Scrum
  Engine <--> LLM
  Engine <--> Sandbox
  Engine <--> MCP
  Bus <--> DB
  DB --> Home
  Sandbox --> Workspace
```

---

## Repository Map

```text
.
├── Cargo.toml                     # Root Rust workspace (edition 2024, MSRV 1.97)
├── rust-toolchain.toml            # Pins Rust 1.97.1 + wasm32-wasip2
├── deny.toml                      # cargo-deny rules (advisories, licenses, bans, sources)
├── crates/
│   ├── office-protocol/           # Wire types, 34 events, 50 commands, FloorLayout, ts-rs exports
│   ├── office-db/                 # SQLite WAL schema v1, single writer thread, reader pool, benchmarks
│   ├── office-llm/                # Streaming SSE adapters, retries/fallback, pricing, OS keyring
│   ├── office-sandbox/            # Wasmtime runtime host, path policy, ADR-0029 shell parser, git safety, Tier 3 jail
│   ├── office-mcp/                # MCP client crate (full implementation in Phase 4)
│   ├── office-engine/             # Guarded DAG state machine, scheduler, file leases, routing, HITL, floor.rs
│   ├── office-scrum/              # Zero-token 2-second alert rules, projections, standup, DECISION_LOG
│   ├── office-daemon/             # Binary: lifecycle, WS server, replay ring, scenario runner, CLI
│   └── office-testkit/            # MockLlmServer & deterministic golden scenario fixtures (saas_mvp, three_agent)
├── wasm-tools/                    # Separate Cargo workspace targeting wasm32-wasip2
│   ├── tool-fs/                   # Sandboxed read / write / patch / list
│   ├── tool-ast/                  # tree-sitter symbols & structural search (8 grammars)
│   └── tool-git/                  # Diff generation (plumbing stays on host via gix)
├── xtask/                         # Build orchestration: build-wasm | extract-icons | gen-ts | sidecar
├── apps/desktop-client/
│   ├── src-tauri/                 # Tauri v2 shell: sidecar spawn/attach, tray, relay, CSP (ADR-0027)
│   ├── src/
│   │   ├── design/                # tokens.css, self-hosted fonts, generated icons.ts, status.ts
│   │   ├── protocol/              # Generated ts-rs bindings (do not edit; run `cargo xtask gen-ts`)
│   │   ├── data/ & workers/       # SharedWorker data layer, reconnect, reducer, 5k-line ring buffers
│   │   ├── stores/                # SolidJS stores patched via reconcile/produce + derived selectors
│   │   ├── components/            # ui/ (DS primitives), product/ (domain widgets), shell/ (TopBar, overlays)
│   │   ├── screens/               # 22 route screens (onboarding, desk, gate, office, board, team, ...)
│   │   ├── office-canvas/         # PixiJS v8 isometric office floor: renderer, baked scene, A*, HTML overlay
│   │   └── lib/                   # Formatting helpers, a11y utilities
│   ├── e2e/                       # Playwright screenshot & axe suites (ds & screens projects)
│   └── scripts/                   # tc-ui-01.mjs: main-thread isolation; tc-ui-02.mjs: office floor under load
├── design/                        # Read-only export of 34 design artboards (never edit manually)
├── docs/                          # Specs, implementation_plan.md, adr/, budget-ledger.md, spikes.md
└── spikes/                        # Phase 0 measurement spikes (separate workspace)
```

---

## Data Flow & Wire Protocol

1. **Single source of truth:** `office-daemon` owns all persistent state (`office.db`, SQLite WAL). Clients never talk to SQLite directly.
2. **Authentication ([ADR-0011](docs/adr/0011-loopback-websocket.md)):** The daemon binds `ws://127.0.0.1:<random-port>/v1` and writes a per-launch token to `~/.virtual-office/run/endpoint.json` (user-readable only). Clients must match the `Origin` allowlist and send `Hello { token, client, protocol, last_seen_seq }` first.
3. **Wire format:** Binary **MessagePack** (`rmp-serde` named fields ↔ `@msgpack/msgpack`) in production; JSON when debugging. Types are generated from Rust via `cargo xtask gen-ts` and verified by Rust → TS parity tests.
4. **Coalescing & Replay:** Token stream chunks coalesce in **16 ms micro-batches** (≤ 60 envelopes/s per channel, `TC-WIRE-03`). Gaps ≤ 500 events replay from memory (`TC-WIRE-01`); larger gaps send a fresh `OfficeSnapshot` (`TC-WIRE-02`).
5. **Main-thread isolation (`TC-UI-01`):** A **SharedWorker** (with dedicated Worker / in-page fallbacks) owns the WebSocket, keeps 5,000-line ring buffers per agent/stream, and flushes updates to the page at **30 Hz** so CodeMirror and PixiJS stay smooth.

---

<!-- The issues of Phase 3 link here by the section's former name. -->
<a id="phase-3-contributor-guide-building-srcoffice-canvas"></a>

## The Office Floor: `src/office-canvas/`

The floor is a PixiJS v8 engine of its own under `apps/desktop-client/src/office-canvas/` (Phase 3), hosted by the Office screen.

```text
SolidJS stores ─ floorModel() ─► OfficeCanvas.tsx ─ update(model), walk(walk) ─► floor.ts
                                       │                                          │
                                       ▼                                          ├─ renderer.ts     canvas, context, the one loop
                                 OverlayLayer.tsx ◄─ camera, walkers' places ─────┤─ scene/          baked room, desks, people, depth order; the plan
                                 names, chips and buttons (HTML)                  ├─ pathfinding/    trips and tile reservations
                                                                                  ├─ signals.ts      pulses, beacons, rack lights, sleep
                                                                                  └─ telemetry.ts    counters for TC-UI-02
```

What the canvas shows goes in as one plain `FloorModel`; what moves between two updates is worked out inside, from the office's clock. There are two ways to look at it, the isometric room and the plan of it (`planView.ts`, `scene/planScene.ts`): `perspective.ts` says where everything is in each, and all the rest is shared. `/__ds/floor` shows the floor alone, with invented offices (development builds only).

### Key contracts & references

| What | Where |
| :--- | :--- |
| Floor layout generator (single source of truth) | [`crates/office-engine/src/floor.rs`](crates/office-engine/src/floor.rs) (`FloorLayout`, `DeskSlot`, `Zone`, `Furniture`, `Hotspot`, `walkable`) |
| Screen host | [`apps/desktop-client/src/screens/office/Office.tsx`](apps/desktop-client/src/screens/office/Office.tsx) |
| Visual spec (procedural vector builders & palettes) | [`design/Office-Iso.dc.html`](design/Office-Iso.dc.html), [`design/DS-Floor-Kit.dc.html`](design/DS-Floor-Kit.dc.html) & [`design/Floor.dc.html`](design/Floor.dc.html) (the plan) |
| Detailed Phase 3 spec (`P3.1`–`P3.11`) | [`docs/implementation_plan.md`](docs/implementation_plan.md#phase-3--2d-office-canvas-tech-prd-phase-3) |
| Relevant ADRs | [ADR-0007](docs/adr/0007-isometric-floor.md) (isometric), [ADR-0008](docs/adr/0008-office-growth.md) (wing growth), [ADR-0009](docs/adr/0009-client-side-pathfinding.md) (client A*), [ADR-0021](docs/adr/0021-night-palette.md) (night palette), [ADR-0028](docs/adr/0028-pixi-renderer.md) (WebGL2 default), [ADR-0031](docs/adr/0031-canvas-runtime.md) (one loop, baked pictures), [ADR-0032](docs/adr/0032-walks.md) (walks) |

### Core rules for `office-canvas/`

- **Stay outside Solid's reactive render loop:** Mount the PixiJS `<canvas>` in an isolated container and push state diffs imperatively so Solid never re-renders on frame ticks.
- **WebGL2 first ([ADR-0028](docs/adr/0028-pixi-renderer.md)):** Initialize with `preference: ['webgl']` (64 ms vs 575 ms for WebGPU in WebView2). It has to be a list: given a plain string, PixiJS falls back to other renderers without a word ([ADR-0031](docs/adr/0031-canvas-runtime.md)). Keep WebGPU optional.
- **Render on demand:** Do not spin an idle 60 FPS ticker when nothing is moving or pulsing.
- **Pre-baked textures, no per-frame blurs:** Cache static scene layers (rebuild only on layout or theme change) and use pre-baked radial textures for monitor/lamp glows.
- **Deterministic A* in the client ([ADR-0009](docs/adr/0009-client-side-pathfinding.md)):** Run pathfinding on `FloorLayout.walkable` with a time-space reservation table so two walkers never occupy the same tile (`TC-UI-02`).
- **Accessible DOM overlays:** Name tags, `+ Hire` chips, and hotspot buttons remain real keyboard-focusable `<button>` elements inside a single CSS-transformed world container (one style write per camera update).
- **Respect `prefers-reduced-motion`:** Replace walks with fades and disable pulsing/blinking when reduced motion is active.

---

## Generated Files (Do Not Edit by Hand)

CI fails if generated files drift from their sources:

| Generated Files | Source | Regenerate Command |
| :--- | :--- | :--- |
| `apps/desktop-client/src/protocol/` (`generated/` & `index.ts`), `crates/office-protocol/fixtures/parity/` | `crates/office-protocol` | `cargo xtask gen-ts` |
| `apps/desktop-client/src/design/icons.ts` | `design/DS-Icons.dc.html` | `cargo xtask extract-icons` |

---

## Verification Pyramid & SLA Budgets

Our testing strategy follows the 5-tier pyramid in [`docs/comprehensive_qa_stress_testing_benchmark_plan.md`](docs/comprehensive_qa_stress_testing_benchmark_plan.md):

1. **Tier 1 — Deterministic Rust Core:** `office-engine`, `office-db`, `office-llm`, `office-scrum` against `MockLlmServer` (`TC-DAG-*`, `TC-LOCK-*`, `TC-ROUTE-*`, `TC-PEER-*`, `TC-BUDGET-*`).
2. **Tier 2 — Wire Protocol & UI Budgets:** Replay/coalescing (`TC-WIRE-*`), main-thread isolation (`TC-UI-01`), 60 FPS canvas & A* (`TC-UI-02`), prompt rollback (`TC-UI-03`), Playwright visual/axe baselines.
3. **Tier 3 — Sandbox Security & Escape Ops:** Traversal, symlink escape, dotfiles, fuel exhaustion (`SEC-FS-*`), shell injection, env scrubbing, secret redaction, fork/memory bombs (`SEC-CMD-*`).
4. **Tier 4 — Chaos & Stress (Phase 5):** 16-agent war room, 24 h soak, `SIGKILL` recovery, provider blackout, tap barrage (`CHAOS-*`).
5. **Tier 5 — Live Golden Benchmarks (Phase 5):** End-to-end projects against real LLM providers.

Tracked metrics and targets live in [`docs/budget-ledger.md`](docs/budget-ledger.md):
- Daemon idle RSS: **≤ 22 MB** (measured **18.9–20.1 MB**)
- Client idle RSS: **≤ 50 MB** (measured **28.6–29.0 MB**)
- Combined peak RSS (8 agents + canvas): **≤ 180 MB**
- Canvas FPS: **60 FPS** (warning 55, fail < 50)
- Main-thread long task during bursts: **≤ 8 ms** pass / **≤ 16 ms** hard limit
- Tap-on-shoulder interrupt: **≤ 25 ms** (measured **0.1–0.8 ms** in engine)
- SQLite WAL write p99: **≤ 1.5 ms** (measured **0.76–0.80 ms**)
- Installer size: **≤ 18 MB**
