# ADR-0007: Isometric floor on a top-down tile grid

- Status: Accepted (2026-12-24: the plan view is built as well, owner question 1 in plan §8)
- Date: 2026-11-30
- Refs: `technical_prd.md` §8.3; design `Main`, `Office-Iso`, `Floor`, `DS-Floor-Kit`; plan D6, §1.5

## Context

The technical PRD and the floor kit describe a top-down 32 px tile engine. The main screen in the design uses the isometric Office-Iso scene. A top-down `Floor` component also existed at that time, but no screen used it.

## Decision

The logical model stays a top-down tile grid: A*, desk slots and wings live there. PixiJS renders it isometrically with the Office-Iso projection `P(x, y, z) = [OX + (x − y)·36, OY + (x + y)·18 − z]`. The plan view (P3.11) is a second way to look at the same office. Its projection is `P(x, y) = [64x, 64y]`: a tile is two squares of the drawn 32 px grid wide and two high, because only then do the layout's desks have the artboard's 128 × 64 px, and people of 46 px room to pass each other.

## Consequences

One world model serves both projections. The plan view reuses the same layout and state, and the same walks, camera and buttons (`office-canvas/perspective.ts`). The floor opens isometric; a button in its toolbar shows the plan, which is then there at the next start, too.
