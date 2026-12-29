# Contributing

Thanks for your interest in **AI Office**! This guide covers fast-start setup, claiming an issue, every automated check CI runs, and the repository's conventions.

## Before you start

- Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).
- Report security problems **privately** as described in [SECURITY.md](SECURITY.md), never in a public issue.
- Read [ARCHITECTURE.md](ARCHITECTURE.md) for a quick map of the codebase and the Phase 3 canvas contract.
- For anything beyond a small fix, open an issue or join the discussion on an existing one before writing code.
- The specs in [`docs/`](docs/) are the source of truth: the technical PRD, the security specification, the QA plan, and the [implementation plan](docs/implementation_plan.md).

---

## Quick Contributor Paths

Pick the setup that matches what you are working on:

### Path A: Frontend / Phase 3 Canvas Fast-Start (no Rust or WASI SDK)

If you are working on `apps/desktop-client/src/office-canvas/`, UI components, styling, or accessibility tests, you only need **Node 22** and **pnpm 10**:

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm dev                                      # web client at http://localhost:1420
pnpm --filter desktop-client test:ui --project ds   # Design System gallery, office floor + axe a11y checks
```

### Path B: Full Stack (Rust Daemon + WASI Sandbox + Desktop App)

Install the prerequisites listed in the [README](README.md#option-b-full-stack-rust-daemon--wasi-sandbox--desktop-app) (Rust `1.97.1` via rustup, Node 22, pnpm 10, and WASI SDK 34), then:

```powershell
pnpm install
cargo xtask build-wasm   # precompiled WASI tools in target/tools; sandbox, engine & daemon tests load them
cargo build --workspace
```

On Windows without the Visual Studio C++ workload, the GNU toolchain needs `CARGO_TARGET_DIR` set to a path without spaces ([ADR-0022](docs/adr/0022-windows-dev-toolchain.md)).

---

## Claiming an Issue & Submitting a PR

1. Browse open issues labeled [`status:ready`](https://github.com/FarazGolshahii/AI-Office/issues?q=is%3Aopen+label%3A%22status%3Aready%22) or [`good first issue`](https://github.com/FarazGolshahii/AI-Office/issues?q=is%3Aopen+label%3A%22good+first+issue%22).
2. Comment on the issue to claim it (see [GOVERNANCE.md](GOVERNANCE.md#working-on-issues)).
3. Fork the repository and create a branch from `main` (e.g., `feat/p3-1-pixi-bootstrap` or `fix/windows-pipe-hash`).
4. Keep each PR focused on **one logical change**, with tests and clear notes.
5. Open a PR using a [Conventional Commit title](#commits-and-pull-requests), fill out the PR template, and link the issue (`Closes #<number>`).

---

## Local Checks

Run the checks relevant to your changes before opening a pull request:

```powershell
# Rust (root workspace + WASI tools)
cargo fmt --all --check
cargo fmt --manifest-path wasm-tools/Cargo.toml --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cargo run -p office-daemon -- run --scenario crates/office-testkit/fixtures/saas_mvp
cargo run -p office-daemon -- run --scenario crates/office-testkit/fixtures/three_agent --mock

# Web / Client
pnpm typecheck
pnpm test
pnpm build:web
pnpm --filter desktop-client test:ui --project ds
```

### Generated files

Some files are generated and checked in, and CI fails when they are out of date. Do not edit them by hand: change the source, regenerate, and commit the result.

| Files | Source | Regenerate with |
|---|---|---|
| `apps/desktop-client/src/protocol/` (`generated/` and `index.ts`), `crates/office-protocol/fixtures/parity/` | `crates/office-protocol` | `cargo xtask gen-ts` |
| `apps/desktop-client/src/design/icons.ts` | `design/DS-Icons.dc.html` | `cargo xtask extract-icons` |

---

## Automated Validation Pipeline

Every pull request is checked automatically by four workflows:

| Workflow | What it validates |
| :--- | :--- |
| **`pr-validation.yml`** | Conventional Commit PR title, non-empty PR description, read-only `design/` protection (requires `design-export` label), LF line endings, and helpful warnings (issue link, `ADR-0001` version bump check, canvas test check) |
| **`pr-triage.yml`** | Automatic area labels from touched files (`.github/labeler.yml`), PR size labels (`size/XS`–`size/XL`), and first-time contributor welcome message |
| **`ci.yml`** | **Rust** (`macos-15-intel` + `windows-latest`): fmt & clippy on root + `wasm-tools`, WASI build, workspace tests, both Phase 1 exit harnesses, TS protocol parity, icon sync · **Web** (`ubuntu-latest` + `windows-latest`): typecheck, Vitest unit tests, production build · **UI & A11y** (`windows-latest`): Playwright Design System and office floor + `axe` + `TC-UI-01` and `TC-UI-02` telemetry · Unified **`CI Gate`** |
| **`security.yml` & `codeql.yml`** | Gitleaks secret scanning, `cargo-deny` (RustSec advisories, licenses, bans, sources), `pnpm audit`, and CodeQL static analysis (JS/TS) |

---

## Conventions

- **Decisions.** Architecture decisions are recorded in [`docs/adr/`](docs/adr/). A change that makes or reverses one adds an ADR (next free number, same layout) and a row in the [ADR index](docs/adr/README.md).
- **Dependencies.** Versions are pinned in the root `Cargo.toml` (`[workspace.dependencies]`) and `package.json` files, and recorded in [ADR-0001](docs/adr/0001-stack-and-versions.md). A version change updates both.
- **Design.** `design/` is a read-only export of the design canvas. Re-export the canvas instead of editing it ([`design/README.md`](design/README.md)).
- **Budgets.** Size, memory, and latency budgets live in [`docs/budget-ledger.md`](docs/budget-ledger.md). A change that moves a measured number updates the ledger.
- **Tests.** A test that implements a case from the [QA plan](docs/comprehensive_qa_stress_testing_benchmark_plan.md) names its ID (for example `TC-WIRE-01`, `TC-UI-02`, or `SEC-CMD-03`), so every case can be traced to code.
- **Style.** `rustfmt` and [`.editorconfig`](.editorconfig): UTF-8, LF line endings, a final newline, 4-space indents in Rust and 2 elsewhere. Clippy warnings are errors.

## Commits and pull requests

- Commit messages and **PR titles** follow [Conventional Commits](https://www.conventionalcommits.org/): `type(scope): summary`, imperative mood, at most 72 characters, for example `feat(canvas): add isometric projection and camera zoom`.
  - **Types:** `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `build`, `ci`, `chore`, `revert`.
  - **Scopes:** a crate or area, such as `protocol`, `db`, `llm`, `sandbox`, `mcp`, `engine`, `scrum`, `daemon`, `testkit`, `client`, `canvas`, `wasm-tools`, `xtask`, `spikes`, `design`, `docs`, `ci`, `deps`, or `oss`.
- Keep each pull request to one logical change, with its tests, and fill in the pull request template.
- All required checks must be green before a pull request is merged.

## License

Unless you explicitly state otherwise, any contribution intentionally submitted for inclusion in the work by you, as defined in the Apache-2.0 license, shall be dual licensed as in the [README](README.md#license), without any additional terms or conditions.
