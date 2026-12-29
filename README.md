<p align="center">
  <img src="apps/desktop-client/public/favicon.svg" alt="AI Office" width="48" height="48">
</p>

<h1 align="center">AI Office</h1>

<p align="center">
  Watch, steer, and budget an autonomous AI software team on a local isometric floor.
</p>

<p align="center">
  <a href="https://github.com/FarazGolshahii/AI-Office/actions/workflows/ci.yml"><img src="https://github.com/FarazGolshahii/AI-Office/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="#license"><img src="https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-17181C.svg" alt="License: MIT OR Apache-2.0"></a>
  <a href="rust-toolchain.toml"><img src="https://img.shields.io/badge/rust-1.97.1-17181C.svg" alt="Rust 1.97.1"></a>
</p>

<p align="center">
  <a href="#more-screens">Screens</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#quickstart">Quickstart</a> ·
  <a href="#open-desks">Open desks</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <img src="apps/desktop-client/e2e/screens/__screenshots__/live.spec.ts/live-office-night-win32.png" alt="AI Office — live midnight isometric floor with Kai streaming code" width="100%">
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="apps/desktop-client/e2e/screens/__screenshots__/live.spec.ts/live-inspector-win32.png" alt="Live code stream and acceptance criteria in Desk Inspector" width="100%">
      <sub><strong>Desk Inspector</strong> · live code stream &amp; criteria</sub>
    </td>
    <td width="50%" align="center">
      <img src="apps/desktop-client/e2e/screens/__screenshots__/tap.spec.ts/tap-win32.png" alt="Tap on the shoulder drawer pausing Kai mid-task" width="100%">
      <sub><strong>Tap on Shoulder</strong> · pause &amp; steer in &lt; 25 ms</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="apps/desktop-client/e2e/screens/__screenshots__/live.spec.ts/live-workflow-win32.png" alt="Directed routing graph showing handoffs, consults, and rework loops" width="100%">
      <sub><strong>Routing Graph</strong> · handoffs, gates &amp; rework loops</sub>
    </td>
    <td width="50%" align="center">
      <img src="apps/desktop-client/e2e/screens/__screenshots__/frozen.spec.ts/frozen-cap-win32.png" alt="Hard budget cap reached dialog pausing all agents cleanly" width="100%">
      <sub><strong>Budget Freeze</strong> · hard dollar cap, zero lost work</sub>
    </td>
  </tr>
</table>

<p align="center">
  <sub>Every screen above is a real Playwright capture against a live <code>office-daemon</code> — not a mockup.</sub>
</p>

<details id="more-screens">
<summary align="center"><strong>Explore 8 more live screens</strong> — Day lighting · Hire wizard · Scrum briefing · Alerts · Sprint board · Approval gate · Costs · Delivery</summary>
<br>
<table>
  <tr>
    <td width="50%" align="center">
      <img src="apps/desktop-client/e2e/screens/__screenshots__/live.spec.ts/live-office-win32.png" alt="Office floor in day lighting" width="100%">
      <sub><strong>Day Lighting</strong> · sunlit floor palette</sub>
    </td>
    <td width="50%" align="center">
      <img src="apps/desktop-client/e2e/screens/__screenshots__/live.spec.ts/live-hire-1-identity-win32.png" alt="Five-step hire wizard" width="100%">
      <sub><strong>Hire Wizard</strong> · custom roles, models &amp; tool sandboxes</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="apps/desktop-client/e2e/screens/__screenshots__/live.spec.ts/live-briefing-win32.png" alt="Scrum Master status briefing" width="100%">
      <sub><strong>Status Briefing</strong> · zero-token Scrum rules</sub>
    </td>
    <td width="50%" align="center">
      <img src="apps/desktop-client/e2e/screens/__screenshots__/live.spec.ts/live-alerts-win32.png" alt="Alerts and package install approval drawer" width="100%">
      <sub><strong>Alerts &amp; Approvals</strong> · loops, installs &amp; security</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="apps/desktop-client/e2e/screens/__screenshots__/live.spec.ts/live-board-win32.png" alt="Six-column sprint board with Scrum advisories" width="100%">
      <sub><strong>Sprint Board</strong> · 6 columns &amp; bottleneck advisories</sub>
    </td>
    <td width="50%" align="center">
      <img src="apps/desktop-client/e2e/screens/__screenshots__/gate.spec.ts/gate-review-win32.png" alt="Blueprint approval gate sign-off" width="100%">
      <sub><strong>Approval Gate</strong> · sign off before build unlocks</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="apps/desktop-client/e2e/screens/__screenshots__/live.spec.ts/live-costs-win32.png" alt="Costs dashboard and live token ledger" width="100%">
      <sub><strong>Costs &amp; Ledger</strong> · live spend vs. cap</sub>
    </td>
    <td width="50%" align="center">
      <img src="apps/desktop-client/e2e/screens/__screenshots__/done.spec.ts/done-delivered-win32.png" alt="Delivery report with QA verification evidence" width="100%">
      <sub><strong>Delivery Report</strong> · QA proof &amp; untouched <code>main</code></sub>
    </td>
  </tr>
</table>
</details>

---

## Architecture

```mermaid
flowchart LR
  Client["Tauri v2 + SolidJS<br/>SharedWorker · 30 Hz rings"] <-->|"Loopback WS · MessagePack"| Daemon["office-daemon<br/>Rust · Tokio · SQLite WAL"]
  Daemon --> Engine["DAG Engine & Scrum<br/>State machine · Budget caps"]
  Daemon --> Sandbox["Wasmtime WASI P2<br/>tool-fs · tool-git · tool-ast"]
  Daemon --> Git["gix Worktrees<br/>Isolated branches · Undo"]
  Daemon --> LLM["LLM Router<br/>OpenRouter · Anthropic · Ollama"]
```

| Idle daemon RSS | SQLite WAL (p99) | Engine interrupt | Compressed daemon | Accessibility |
| :---: | :---: | :---: | :---: | :---: |
| **19.1 MB** | **0.78 ms** | **< 1 ms** | **4.95 MB** | **0 axe violations** |

<sub>Windows x64 release builds · tracked in <a href="docs/budget-ledger.md"><code>docs/budget-ledger.md</code></a> · 32 ADRs in <a href="docs/adr/README.md"><code>docs/adr/</code></a>.</sub>

## Quickstart

Runs end-to-end with zero API keys using deterministic scenario playback ([ADR-0030](docs/adr/0030-scenario-director-office-clock.md)).

```bash
pnpm install
cargo xtask build-wasm   # compile WASI tools into target/tools/
cargo build --workspace
pnpm tauri dev           # launch desktop window + office-daemon
```

Jump straight to any screen in the browser (`http://localhost:1420`):

```bash
# kickoff | gate | live | tap | warning | frozen | done
cargo run -p office-daemon -- run --scenario crates/office-testkit/fixtures/saas_mvp --branch happy --stop-at live --dev
pnpm dev
```

<details>
<summary>Prerequisites, daemon CLI, and test commands</summary>

- **Rust 1.97.1** (`rust-toolchain.toml` pins `wasm32-wasip2`) · **Node 22** · **pnpm 10** · **WASI SDK 34** (`WASI_SDK_PATH`)
- **Windows:** Visual Studio C++ workload (or [ADR-0022](docs/adr/0022-windows-dev-toolchain.md)) · **macOS:** Xcode CLT

```bash
cargo run -p office-daemon -- doctor                                                       # check local environment
cargo run -p office-daemon -- ctl health                                                   # version | endpoint | shutdown
cargo run -p office-daemon -- run --scenario crates/office-testkit/fixtures/three_agent --mock
cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace
pnpm typecheck && pnpm test
cargo xtask gen-ts                                                                         # sync TS protocol bindings
```

</details>

## Open desks

| Phase | Scope | Status |
| :--- | :--- | :---: |
| **0 · Foundations** | Spikes, 30 ADRs, design tokens, golden scenario | Done |
| **1 · Core daemon** | DAG engine, WASI sandbox, git worktrees, LLM router, Scrum | Done |
| **2 · Desktop client** | Tauri shell, SharedWorker, 22 screens, 101 visual baselines | Done |
| **3 · 2D office canvas** | PixiJS v8 isometric floor and plan view, A* pathfinding, 60 FPS | Built, last checks open |
| **4 · Index, containers & MCP** | `sqlite-vec` code index, Docker/Podman tier, `office-mcp` | **Open** |
| **5 · Hardening & release** | 16-agent stress & soak suites, CI SLA gates, installers | Planned |

Pick a desk to see exact entry points:

<details>
<summary><strong>PixiJS v8 / WebGL</strong> — live isometric floor &amp; A* pathfinding (Phase 3)</summary>
<br>
<a href="design/Office-Iso.dc.html"><code>Office-Iso.dc.html</code></a> in PixiJS <code>Graphics</code>, baked once and drawn on demand, with tile-reserved A* at 60 FPS. Open: frame times and memory on macOS (WKWebView), and WebGPU measured there.<br>
<strong>Entry:</strong> <a href="apps/desktop-client/src/office-canvas/"><code>office-canvas/</code></a> · <a href="ARCHITECTURE.md#the-office-floor-srcoffice-canvas">Architecture</a> · <a href="docs/adr/0007-isometric-floor.md">ADR-0007</a> · <a href="docs/adr/0031-canvas-runtime.md">ADR-0031</a> · <a href="docs/adr/0032-walks.md">ADR-0032</a> · <a href="https://github.com/FarazGolshahii/AI-Office/issues/new?template=feature_request.yml">Claim desk →</a>
</details>

<details>
<summary><strong>macOS / Tauri</strong> — Apple Silicon bring-up &amp; sidecar bundle</summary>
<br>
Verify tray relay, WKWebView worker fallback, <code>pnpm tauri:bundle</code>, and macOS baselines.<br>
<strong>Entry:</strong> <a href="apps/desktop-client/src-tauri/"><code>src-tauri/</code></a> · <a href="docs/adr/0011-loopback-websocket.md">ADR-0011</a> · <a href="docs/adr/0020-window-close-tray.md">ADR-0020</a> · <a href="https://github.com/FarazGolshahii/AI-Office/issues/new?template=feature_request.yml">Claim desk →</a>
</details>

<details>
<summary><strong>Rust / Search</strong> — incremental <code>sqlite-vec</code> code index (Phase 4.1)</summary>
<br>
Watch the worktree with <code>notify</code>, chunk with <code>tool-ast</code>, query top-10 in ≤ 18 ms.<br>
<strong>Entry:</strong> <a href="crates/office-db/"><code>office-db/</code></a> · <a href="wasm-tools/tool-ast/"><code>tool-ast/</code></a> · <a href="docs/adr/0024-vector-memory.md">ADR-0024</a> · <a href="https://github.com/FarazGolshahii/AI-Office/issues/new?template=feature_request.yml">Claim desk →</a>
</details>

<details>
<summary><strong>Rust / Containers</strong> — Docker &amp; Podman sandbox tier (Phase 4.3)</summary>
<br>
Run builds in ephemeral <code>--network none</code> containers via <code>bollard</code> + registry-only install egress.<br>
<strong>Entry:</strong> <a href="crates/office-sandbox/"><code>office-sandbox/</code></a> · <a href="docs/adr/0025-containers-bollard.md">ADR-0025</a> · <a href="https://github.com/FarazGolshahii/AI-Office/issues/new?template=feature_request.yml">Claim desk →</a>
</details>

<details>
<summary><strong>Rust / MCP</strong> — external tool bridge per agent role (Phase 4.4)</summary>
<br>
Implement stdio and HTTP/SSE MCP clients in <code>office-mcp</code> with redaction and approval gates.<br>
<strong>Entry:</strong> <a href="crates/office-mcp/"><code>office-mcp/</code></a> · <a href="docs/implementation_plan.md">Plan (P4.4)</a> · <a href="https://github.com/FarazGolshahii/AI-Office/issues/new?template=feature_request.yml">Claim desk →</a>
</details>

<p align="center">
  <br>
  <a href="CONTRIBUTING.md">Contributing guide</a> ·
  <a href="https://github.com/FarazGolshahii/AI-Office/issues">Open issues</a> ·
  <a href="https://github.com/FarazGolshahii/AI-Office/issues/new?template=bug_report.yml">Report a bug</a> ·
  <a href="https://github.com/FarazGolshahii/AI-Office/issues/new?template=feature_request.yml">Propose a feature</a> ·
  <a href="CODE_OF_CONDUCT.md">Code of Conduct</a>
</p>

---

<a id="license"></a>
## Specs · Security · License

- **Docs:** [Implementation plan](docs/implementation_plan.md) · [Technical PRD](docs/technical_prd.md) · [Security spec](docs/security_sandboxing_resilience_specification.md) · [ADRs](docs/adr/README.md) · [Budget ledger](docs/budget-ledger.md)
- **Security:** Report vulnerabilities privately via [GitHub Security Advisories](https://github.com/FarazGolshahii/AI-Office/security/advisories/new) ([SECURITY.md](SECURITY.md)).
- **License:** Dual-licensed under [Apache-2.0](LICENSE-APACHE) or [MIT](LICENSE-MIT), at your option. Contributions are dual-licensed under the same terms.
