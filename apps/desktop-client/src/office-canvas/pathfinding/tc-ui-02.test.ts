// @vitest-environment node
// TC-UI-02: "Trigger simultaneous AgentWalkTriggered handoff animations for 12 agents across a 32x24
// office grid with dynamic obstacle desks. Verify zero path collisions." The 58 FPS half of the case
// is measured in a real browser (scripts/tc-ui-02.mjs).

import { describe, expect, it } from 'vitest';
import { random } from '../testing';
import { audit, office, randomFloor, tcUi02Floor, walkTo, type Findings, type TestFloor, type Walked } from './testing';
import { WalkController } from './walker';

const FRAME = 16;

/** Lets people walk and collects every trip that was made, stopped ones as far as they got. */
function simulate(c: WalkController, frames: number, eachFrame: (now: number, frame: number) => void): Walked[] {
  const trips = new Map<object, Walked>();
  let now = 0;
  for (let frame = 0; ; frame++, now = frame * FRAME) {
    if (frame < frames) eachFrame(now, frame);
    const due = c.update(now);
    for (const w of c.walkers) trips.set(w.trip, { id: w.walk.agentId, trip: w.trip });
    if (due === Infinity && frame >= frames) break;
    if (frame > frames + 20_000) throw new Error('somebody never came home');
  }
  expect(c.holds).toBe(0);
  return [...trips.values()];
}

const clean = (found: Findings) => {
  expect(found.problems).toEqual([]);
  expect([found.vertexCollisions, found.edgeSwaps]).toEqual([0, 0]);
  // Not only on ticks: two walkers on the grid are a tile apart at every instant.
  expect(found.closestOnGrid).toBeGreaterThan(1 - 1e-9);
};

function controller(floor: TestFloor): WalkController {
  const c = new WalkController();
  c.setFloor(floor.layout, floor.places, 0);
  return c;
}

describe('TC-UI-02', { timeout: 30_000 }, () => {
  it('12 simultaneous walkers on a 32 × 24 grid with desks: no tile shared, no swap', () => {
    const floor = tcUi02Floor(12);
    expect([floor.layout.tiles_w, floor.layout.tiles_h, floor.places.size]).toEqual([32, 24, 12]);
    const c = controller(floor);
    let together = 0;
    const trips = simulate(c, 1, () => {
      for (let i = 0; i < 12; i++) c.add(walkTo(`p${i}`, `p${(i + 5) % 12}`, 0));
    });
    for (const t of [2000, 3000, 4000]) together = Math.max(together, trips.filter(({ trip }) => trip.stops[0].leave <= t && trip.stops[trip.stops.length - 1].arrive >= t).length);
    expect(trips).toHaveLength(12);
    expect(together).toBe(12);
    clean(audit(floor, trips));
  });

  it('the same walks give the same trips every time', () => {
    const run = () => {
      const floor = tcUi02Floor(12);
      const c = controller(floor);
      return simulate(c, 1, () => {
        for (let i = 0; i < 12; i++) c.add(walkTo(`p${i}`, `p${(i + 7) % 12}`, 0));
      });
    };
    expect(run()).toEqual(run());
  });

  it('stays clean while desks appear and disappear on the way', () => {
    const rnd = random(2);
    const floor = tcUi02Floor(12);
    const c = controller(floor);
    const people = [...floor.places.keys()];
    let layout = floor.layout;
    let stopped = 0;
    let least = Infinity;
    simulate(c, 4000, (now, frame) => {
      if (frame % 60 === 0) c.add(walkTo(people[Math.floor(rnd() * 12)], people[Math.floor(rnd() * 12)], now));
      if (frame % 12 === 0) for (const id of people) if (!c.walker(id)) c.add(walkTo(id, people[Math.floor(rnd() * 12)], now));
      if (frame % 90 === 45) {
        // A desk of two tiles moves into the aisles, wherever nobody has their place.
        const [x, y] = [Math.floor(rnd() * 31), 4 + Math.floor(rnd() * 19)];
        const free = [...floor.places.values()].every((p) => Math.abs(p.x - x - 1) > 2 || Math.abs(p.y - y - 0.5) > 1.5);
        if (free) {
          const walkable = floor.layout.walkable.slice();
          walkable[y * 32 + x] = walkable[y * 32 + x + 1] = 0;
          layout = { ...floor.layout, walkable };
          c.setFloor(layout, floor.places, now);
          stopped += [...c.walkers].filter((w) => w.phase === 'stopped').length;
        }
      }
      // What is drawn: whoever walks is on open floor, and nobody touches anybody, not even while they fade away.
      const seen = [...c.walkers].filter((w) => w.away > 0);
      for (const w of seen) if (w.phase !== 'stopped' && w.walked >= 1 && w.walked <= w.trip.stops.length - 2) expect(layout.walkable[Math.floor(w.y) * 32 + Math.floor(w.x)]).toBe(1);
      for (let i = 0; i < seen.length; i++) for (let j = i + 1; j < seen.length; j++) least = Math.min(least, Math.hypot(seen[i].x - seen[j].x, seen[i].y - seen[j].y));
    });
    expect(stopped).toBeGreaterThan(3);
    expect(least).toBeGreaterThan(0.6);
  });

  it.each([8, 16, 24])('an office of %i walks back and forth for a minute, escalations included', (staff) => {
    const rnd = random(staff);
    const floor = office(staff);
    const c = controller(floor);
    const people = [...floor.places.keys()];
    const trips = simulate(c, 60_000 / FRAME, (now, frame) => {
      if (frame % 20) return;
      const id = people[Math.floor(rnd() * people.length)];
      const to = people[Math.floor(rnd() * people.length)];
      if (id !== to) c.add(walkTo(id, to, now, rnd() < 0.15 ? { toAgentId: null, escalation: true } : {}));
    });
    expect(trips.length).toBeGreaterThan(40);
    const found = audit(floor, trips);
    clean(found);
    // Getting up and sitting down included, nobody ever touches.
    expect(found.closest).toBeGreaterThan(0.75);
  });

  it('100 random floors with up to 14 people, everybody walking at once', () => {
    let trips = 0;
    let closest = Infinity;
    for (let seed = 1; seed <= 100; seed++) {
      const rnd = random(seed);
      const floor = randomFloor(rnd);
      const people = [...floor.places.keys()];
      if (people.length < 2) continue;
      const c = controller(floor);
      const walked = simulate(c, 200, (now, frame) => {
        if (frame % 100 === 0) for (const id of people) c.add(walkTo(id, people[Math.floor(rnd() * people.length)], now));
      }).filter(({ trip }) => trip.stops.length > 3 || trip.stops[1].arrive - trip.stops[0].leave !== 80);
      if (!walked.length) continue;
      const found = audit(floor, walked);
      clean(found);
      trips += walked.length;
      closest = Math.min(closest, found.closest);
    }
    expect(trips).toBeGreaterThan(1300);
    expect(closest).toBeGreaterThan(0.6);
  });
});
