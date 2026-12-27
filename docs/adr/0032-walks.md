# ADR-0032: A walk is planned as a whole and holds both tiles of every step

- Status: Accepted
- Date: 2026-12-24
- Refs: `implementation_plan.md` P3.7, P3.8; QA plan TC-UI-02; ADR-0009; code: `apps/desktop-client/src/office-canvas/pathfinding/`

## Context

ADR-0009 puts A* with a time-space reservation table in the client. The usual form searches tiles × time steps, and a walker reserves one tile for each step. On our floors that is not enough:

- **It is too slow.** When the one door of the CEO's office is busy, a single trip takes 16,000 states and 21 ms, more than a frame.
- **People still touch.** Reservations hold at whole steps. In between, two people cut the same corner 0.71 tiles apart.
- **Some never come home.** The way out and the way back were planned one after the other: 13 of 680 people found their way back closed.

## Decision

1. **Time is not cut into steps.** For each tile the table keeps the intervals in which it is taken, in whole milliseconds. A search state is a tile in one of its free intervals (safe-interval path planning), so waiting costs one state however long it takes.
2. **A step holds both of its tiles while it lasts.** Intervals on a tile never overlap, so nobody shares a tile or changes places with anybody, at any moment.
3. **One search plans the whole trip:** out, the handoff beside the colleague, and home. It is reserved as a whole, or not at all, and never changes afterwards.
4. **The estimate is the exact time the rest takes on an empty floor**, from two floods around the desks. It is never too high, so the first trip found is the shortest one that is still free.
5. **The order is total** (arrival, then the longer way behind, then x, then y). The same floor and the same requests give the same routes on every machine.
6. **One trip is planned in a frame**, which keeps frames short. Those who leave together set out a frame apart. Where frames keep taking longer than 1/60 s, as without a graphics card, up to four are planned in each: nobody sets out much later there than on a fast computer. A single late frame changes nothing, or the next one would be late as well.
7. **When the floor changes under a walk** (a desk or a wing is put up, the person is dismissed or stuck), the reservations are given back and the person fades home. Whoever was dismissed fades where they are; in the plan view, where nobody is on the canvas, their token goes at once. Nobody walks through furniture.
8. **News that comes late puts nobody behind.** A trip that could have begun more than a second ago is planned from that moment on and around those who were on their way then, so that the walker is where they would be by now (ADR-0031, point 3). One that is more than 30 s old is dropped.

## Consequences

- Walkers on the grid stay at least one tile apart, proved for the lattice and checked by an auditor that shares no code with the planner (`pathfinding/testing.ts`). While somebody sits down or gets up it can be 0.8 tiles; a body is 0.43 wide.
- A trip is always found: reservations end, and a person can wait at their own desk, whose tiles nobody else may enter. Somebody who is walled in fades to their colleague and back.
- For V tiles and R reservations a trip costs O((V + R) log (V + R)) time. Measured with 12 people on 32 × 24 tiles: half of them take about 0.25 ms, 99 % about 1 ms.
- Trips are the shortest in the order they are asked for, not all together. In an office where all 24 people walk at once, the last one waited 5.9 s before leaving.
- With reduced motion people fade to the colleague and back, and reserve the place there all the same.
