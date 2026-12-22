# Roadmap

This roadmap tracks the public milestones of **Virtual AI Software Office (`office-core`)** from foundations to `v0.1.0`. The detailed engineering specification lives in [`docs/implementation_plan.md`](docs/implementation_plan.md).

---

## Status Overview

| Phase | Goal | Status | Milestone |
| :--- | :--- | :--- | :--- |
| **Phase 0** | Bootstrap, CI skeleton, 7 technical spikes, design export & tokens, 30 ADRs, golden scenario | Complete (Windows) | — |
| **Phase 1** | Rust daemon, wire protocol v1, SQLite WAL, LLM adapters, Wasmtime WASI sandbox, Git safety, DAG engine, Scrum rules, exit harness | Complete (Windows) | — |
| **Phase 2** | Tauri v2 desktop shell, SharedWorker data layer, all 22 screens, DS gallery, 101 Playwright + axe baselines, `TC-UI-01` | Complete (Windows) | — |
| **Phase 3** | **2D Isometric Office Canvas (PixiJS v8)** | **Active — Open for Contributors** | [Phase 3 Milestone](https://github.com/FarazGolshahii/AI-Software-Office/milestone/1) |
| **Phase 4** | **Scrum Intelligence, Vector Code Index & MCP** | Planned | [Phase 4 Milestone](https://github.com/FarazGolshahii/AI-Software-Office/milestone/2) |
| **Phase 5** | **Hardening, Stress Benchmarks, Installers & v0.1 Release** | Planned | [Phase 5 Milestone](https://github.com/FarazGolshahii/AI-Software-Office/milestone/3) |

---

## Phase 3 — 2D Isometric Office Canvas (Now Open!)

Phase 3 replaces the SVG placeholder floor (`FloorStage.tsx`) with a GPU-accelerated, locked **60 FPS** PixiJS v8 isometric engine matching the `Office-Iso` and `DS-Floor-Kit` design specs.

- **P3.1** PixiJS v8 WebGL2 renderer bootstrap, resize & context-loss recovery (`good first issue`)
- **P3.2** Isometric projection, camera (zoom/pan/fit) & polygon hit-testing (`good first issue`)
- **P3.5** Day & night floor palettes ported verbatim from `Office-Iso` (`good first issue`)
- **P3.7** Client-side A* pathfinding with time-space reservation & walk animations (`TC-UI-02` core)
- **P3.3** Static isometric scene builders & cached layer textures
- **P3.4** Dynamic desks, procedural avatars, halos, depth sorting & pre-baked glows
- **P3.6** World-space accessible DOM overlay layer & zoom LOD
- **P3.8** Dynamic office growth, desk spawn & wing expansion animations
- **P3.9** Unified signal ticker (working pulse, error beacon, rack LEDs) & idle sleep
- **P3.10** Telemetry, object pooling, 16-agent stress scene, `FloorStage` swap & `TC-UI-02` CI gate
- **P3.11** *(Optional)* Top-down 2D plan view / low-power toggle

**Exit criteria:** Locked 60 FPS with 8 agents streaming + walking, zero A* path collisions (`TC-UI-02`), combined RAM ≤ 180 MB (stretch < 150 MB), and zero WCAG A/AA violations.

Find open Phase 3 tasks in the **[Phase 3 Milestone](https://github.com/FarazGolshahii/AI-Software-Office/milestone/1)** or filter by [`phase:3-canvas`](https://github.com/FarazGolshahii/AI-Software-Office/issues?q=is%3Aopen+label%3A%22phase%3A3-canvas%22).

---

## Phase 4 — Scrum Intelligence & MCP

- **P4.1 Code index:** `notify` watcher + `tree-sitter` chunking + `sqlite-vec` in `<workspace>/.virtual-office/index.db` ([ADR-0024](docs/adr/0024-vector-memory.md)), provider embeddings first or optional `office-indexer` helper (`bge-small-en-v1.5`). SLA: top-10 query ≤ 18 ms on 50k LOC.
- **P4.2 Advanced Scrum:** Smarter clone recommendations, richer projections, gate pre-check rules (field-name consistency, enum mismatches, story-to-endpoint coverage), rules-only fallback.
- **P4.3 Docker / Podman Tier 2 sandbox:** Ephemeral container per command via `bollard` ([ADR-0025](docs/adr/0025-containers-bollard.md)), `--network none`, allowlisted egress proxy for approved installs (`SEC-CMD-04` on Tier 2).
- **P4.4 `office-mcp`:** MCP client (stdio + HTTP/SSE), Settings server registry, per-role tool attachment, output redaction, side-effect approvals.

---

## Phase 5 — Hardening & v0.1 Release

- **P5.1 Chaos & stress:** Stress A (16-agent war room, < 250 MB, ≥ 55 FPS, zero `SQLITE_BUSY`), Stress B (24-hour soak, RSS variance < 5 MB), `CHAOS-01/02/03`.
- **P5.2 CI Stage 3 SLA gates:** Hard build failures on any SLA breach in [`docs/budget-ledger.md`](docs/budget-ledger.md).
- **P5.3 Nightly live golden benchmarks 1–3:** Cost, latency, and autonomy tracking.
- **P5.4 Packaging & signing:** Signed `.msi` (Windows x64/ARM64) and universal `.dmg` (macOS, notarized) ≤ 18 MB.
- **P5.5 Final quality pass:** Full axe & keyboard walkthrough, reduced-motion audit, dark-theme audit, phone-width reflow, locked baselines, user docs.

---

## Out of Scope for v1

To keep v1 focused and lightweight, the following are intentionally out of scope:
- Multi-human collaborative offices
- Voice calls
- Automated production deployments (deploying always stays with you)

## How to Propose Changes

- **Quick ideas or questions:** Start a thread in [GitHub Discussions](https://github.com/FarazGolshahii/AI-Software-Office/discussions).
- **Concrete feature requests:** Open a [Feature Request](https://github.com/FarazGolshahii/AI-Software-Office/issues/new?template=feature_request.yml).
- **Architecture changes:** Open an [RFC / ADR Proposal](https://github.com/FarazGolshahii/AI-Software-Office/issues/new?template=rfc_adr.yml).
