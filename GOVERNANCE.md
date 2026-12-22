# Governance

**Virtual AI Software Office (`office-core`)** is an open-source, dual-licensed (`MIT OR Apache-2.0`) project. This document describes how decisions are made, how issues and pull requests are managed, and how contributors can grow into maintainer roles.

---

## Roles

- **Project Lead / Maintainer:** [`@FarazGolshahii`](https://github.com/FarazGolshahii) — sets overall vision, manages releases, approves architectural decisions, and holds final merge authority.
- **Contributors:** Everyone who opens issues, reports bugs, improves docs, reviews PRs, or submits code.
- **Triage / Core Contributors:** Regular contributors with a track record of high-quality reviews and merged PRs may be invited to help triage issues, review PRs, and co-maintain specific areas (such as `area:canvas` or `platform:macos`).

---

## Working on Issues

We want claiming issues to be fair, transparent, and free of "issue squatting":

1. Pick an open issue labeled **`status:ready`** (check [`good first issue`](https://github.com/FarazGolshahii/AI-Software-Office/issues?q=is%3Aopen+label%3A%22good+first+issue%22) if it's your first PR).
2. **Comment on the issue** to ask to claim it (e.g., *"I'd like to work on this!"*).
3. Wait for assignment or confirmation before starting large changes. New contributors are encouraged to hold **one active issue at a time** so everyone gets a chance to participate.
4. Keep the issue updated if you hit a blocker or need help.
5. **Inactivity policy:** If an assigned issue has no progress update or draft PR for **14 days**, a maintainer will post a friendly check-in; after 7 more days without a reply, it may be reassigned so momentum stays high.

---

## Pull Request Review & Merge Process

1. All pull requests go through automated **PR Validation**, **CI** (macOS + Windows), and **Security** checks.
2. PRs require **at least 1 approving review** from a `CODEOWNERS` maintainer, all review conversations resolved, and green required checks before merging to `main`.
3. Maintainers generally **squash-merge** PRs using Conventional Commit titles so `main` stays clean, readable, and easy to bisect.
4. Draft PRs are welcome early! Open a draft if you want architecture or UX feedback before finishing tests.

---

## Architecture Decisions (ADRs)

Non-trivial architectural choices, protocol changes, dependency upgrades, or changes that reverse an existing decision are recorded as an **Architecture Decision Record** in [`docs/adr/`](docs/adr/README.md).

- Propose a new decision by opening an **[RFC / ADR Proposal](https://github.com/FarazGolshahii/AI-Software-Office/issues/new?template=rfc_adr.yml)** issue before writing large amounts of code.
- Once agreed, include the ADR markdown file (next free number) and an index row in [`docs/adr/README.md`](docs/adr/README.md) in the implementing PR.
- Dependency version bumps must also update [`docs/adr/0001-stack-and-versions.md`](docs/adr/0001-stack-and-versions.md).

---

## Becoming a Regular / Co-Maintainer

We actively welcome help maintaining the project — especially for the PixiJS canvas, macOS verification, and Phase 4 systems. People who consistently:
- deliver well-tested, spec-aligned PRs,
- give constructive, respectful PR reviews to fellow contributors, and
- follow the [Code of Conduct](CODE_OF_CONDUCT.md)

may be invited by the maintainer to take on Triage or Area Maintainer responsibilities.
