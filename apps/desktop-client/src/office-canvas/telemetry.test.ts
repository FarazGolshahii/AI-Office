// @vitest-environment node
// What TC-UI-02 is told about the floor (plan P3.10): if this counted wrong, a floor that is too
// slow or full of people who walk through each other would pass.

import { describe, expect, it } from 'vitest';
import type { FloorPoint } from '../protocol';
import { audit, tcUi02Floor, walkTo, type Walked } from './pathfinding/testing';
import { WalkController, type Walker, type WalkPhase } from './pathfinding/walker';
import { project } from './projection';
import { Telemetry, type Crowd } from './telemetry';
import { random } from './testing';

const PERIOD = 1000 / 60;

/** People who are drawn at these tiles. */
const crowd = (places: Readonly<Record<string, FloorPoint>>): Crowd => ({
  locate: (see) => {
    for (const [id, { x, y }] of Object.entries(places)) {
      const [px, py] = project(x, y);
      see(id, { x: px, y: py });
    }
  },
});
const walker = (phase: WalkPhase, away = 1, since = 0) => ({ walk: walkTo('ana', 'ben'), phase, away, since }) as Walker;

describe('frame times', () => {
  it('are counted from one frame to the next, and not across a rest', () => {
    const telemetry = new Telemetry(() => 0);
    telemetry.frame(1000, 2, false);
    telemetry.frame(1016.7, 3, false);
    telemetry.frame(1033.3, 1, true);
    // An hour later somebody moves again.
    telemetry.frame(3_601_000, 2, false);
    telemetry.frame(3_601_016.7, 2, true);
    const { frames, scripts, fps, dropped } = telemetry.report();
    expect(frames.histogram).toEqual([
      [16.6, 1],
      [16.7, 2],
    ]);
    expect(frames.count).toBe(3);
    expect(scripts.count).toBe(5);
    expect(fps).toBeCloseTo(60, 0);
    expect(dropped).toBe(0);
  });

  it('say how long the slowest took, half of them, 95 % and 99 %, as a sorted list would', () => {
    const rnd = random(11);
    const wrong: string[] = [];
    for (let run = 0; run < 200; run++) {
      const telemetry = new Telemetry(() => 0);
      // Tenths of a ms, as browsers give them. A few are far too slow.
      const times = Array.from({ length: 1 + Math.floor(rnd() * 400) }, () => Math.ceil(rnd() < 0.05 ? rnd() * 4000 : 100 + rnd() * 80) / 10);
      times.reduce((now, ms) => (telemetry.frame(now + ms, 0, false), now + ms), (telemetry.frame(0, 0, false), 0));
      const sorted = [...times].sort((a, b) => a - b);
      const { frames } = telemetry.report();
      const expected = { p50: 0.5, p95: 0.95, p99: 0.99, max: 1 };
      for (const [name, share] of Object.entries(expected)) {
        const [got, want] = [frames[name as 'p50'], sorted[Math.ceil(share * sorted.length) - 1]];
        if (Math.abs(got - want) > 1e-6) wrong.push(`run ${run}: ${name} is ${got}, not ${want}`);
      }
      if (frames.histogram.reduce((n, [, count]) => n + count, 0) !== times.length) wrong.push(`run ${run}: lost some`);
    }
    expect(wrong).toEqual([]);
  });

  it('count every frame a 60 Hz screen had to go without', () => {
    const telemetry = new Telemetry(() => 0);
    let now = 0;
    for (const periods of [1, 1, 2, 1, 4, 1]) telemetry.frame((now += periods * PERIOD), 0, false);
    const { dropped, fps, frames } = telemetry.report();
    expect(dropped).toBe(1 + 3);
    expect(frames.max).toBeCloseTo(4 * PERIOD, 6);
    expect(fps).toBeCloseTo((60 * 5) / 9, 6);
  });

  it('are none on a floor that never moved', () => {
    expect(new Telemetry(() => 7).report()).toMatchObject({ frames: { count: 0, p50: 0, p99: 0, max: 0, histogram: [] }, fps: 0, dropped: 0, closest: null, textures: 7 });
  });
});

describe('people', () => {
  it('collide once when they walk through each other, however many frames that takes, and again when they do it again', () => {
    const telemetry = new Telemetry(() => 0);
    const at = (x: number) => telemetry.look(crowd({ ana: { x, y: 4.5 }, ben: { x: 9 - x, y: 4.5 }, chloe: { x: 1, y: 9 } }));
    for (let x = 3; x <= 6; x += 0.05) at(x);
    expect(telemetry.report()).toMatchObject({ collisions: 1 });
    expect(telemetry.report().closest).toBeCloseTo(0, 6);
    for (let x = 6; x >= 3; x -= 0.05) at(x);
    expect(telemetry.report().collisions).toBe(2);
  });

  it('are as far apart as on the floor, whatever the drawing makes of it', () => {
    for (const [dx, dy] of [
      [0.6, 0],
      [0, 0.6],
      [0.5, -0.5],
      [0.5, 0.5],
    ]) {
      const telemetry = new Telemetry(() => 0);
      telemetry.look(crowd({ ana: { x: 5, y: 5 }, ben: { x: 5 + dx, y: 5 + dy } }));
      expect(telemetry.report().closest).toBeCloseTo(Math.hypot(dx, dy), 9);
      expect(telemetry.report().collisions).toBe(0);
    }
  });

  it('walk through each other as soon as their bodies could touch, whoever they are', () => {
    for (const [apart, collisions] of [
      [0.55, 0],
      [0.45, 1],
    ]) {
      const telemetry = new Telemetry(() => 0);
      // Between the two in the list is somebody who is far away.
      telemetry.look(crowd({ ana: { x: 5, y: 5 }, ben: { x: 12, y: 9 }, chloe: { x: 5 + apart, y: 5 } }));
      expect(telemetry.report().collisions).toBe(collisions);
    }
  });

  it('do not collide with themselves while they fade from one place to another', () => {
    const telemetry = new Telemetry(() => 0);
    const [x, y] = project(5, 5);
    telemetry.look({
      locate: (see) => {
        see('ana', { x, y });
        see('ana', { x: x + 1, y });
      },
    });
    expect(telemetry.report()).toMatchObject({ collisions: 0, closest: null });
  });

  it('arrive or have to stop, once for each walk', () => {
    const telemetry = new Telemetry(() => 0);
    const [ana, ben] = [walker('waiting', 0), walker('out')];
    const look = () => telemetry.follow([ana, ben], 0);
    look();
    expect(telemetry.report()).toMatchObject({ walking: 1, mostWalking: 1, arrived: 0, stopped: 0 });
    Object.assign(ana, { phase: 'out', away: 1 });
    look();
    // Between two slow frames somebody hands over what they brought and is on the way back already.
    ana.phase = 'home';
    ben.phase = 'stopped';
    look();
    look();
    expect(telemetry.report()).toMatchObject({ walking: 2, mostWalking: 2, arrived: 1, stopped: 1 });
    // Whoever has to stop after that did arrive.
    ana.phase = 'stopped';
    look();
    telemetry.follow([], 0);
    expect(telemetry.report()).toMatchObject({ walking: 0, mostWalking: 2, arrived: 1, stopped: 1 });
  });

  it('leave their trips behind, with the moment at which they had to stop, however late somebody looks', () => {
    const telemetry = new Telemetry(() => 0);
    const [ana, ben] = [walker('out'), { ...walker('home'), walk: walkTo('ben', 'ana'), fade: true, trip: { stops: [], goal: 0 } } as Walker];
    telemetry.follow([ana], 5000);
    telemetry.follow([ana, ben], 5016);
    Object.assign(ana, { phase: 'stopped', since: 30 });
    telemetry.follow([ana, ben], 5140);
    Object.assign(ana, { since: 90 });
    telemetry.follow([ana], 5200);
    telemetry.follow([], 5300);
    expect(telemetry.made()).toEqual([
      { id: 'ana', trip: ana.trip, fade: ana.fade, stoppedAt: 5110 },
      { id: 'ben', trip: ben.trip, fade: true, stoppedAt: null },
    ]);
    telemetry.reset();
    expect(telemetry.made()).toEqual([]);
  });

  it('are not all remembered: a floor that is open for days keeps the last walks only', () => {
    const telemetry = new Telemetry(() => 0);
    const walkers = Array.from({ length: 200 }, (_, i) => ({ ...walker('out'), walk: walkTo(`p${i}`, 'ben') }) as Walker);
    for (const w of walkers) telemetry.follow([w], 0);
    const kept = telemetry.made().map((w) => w.id);
    expect(kept).toEqual(walkers.slice(-kept.length).map((w) => w.walk.agentId));
    // More than the scenes of TC-UI-02 have.
    expect(kept.length).toBeGreaterThanOrEqual(32);
    expect(kept.length).toBeLessThan(100);
  });

  it('are counted afresh after a reset, but nothing twice', () => {
    const telemetry = new Telemetry(() => 0);
    const ana = walker('burst');
    const both = crowd({ ana: { x: 5, y: 5 }, ben: { x: 5.2, y: 5 } });
    telemetry.frame(0, 1, false);
    telemetry.frame(50, 1, false);
    telemetry.look(both);
    telemetry.follow([ana], 0);
    telemetry.reset();
    // Whoever is on their way still is.
    expect(telemetry.report()).toEqual({ ...new Telemetry(() => 0).report(), walking: 1, mostWalking: 1 });
    telemetry.frame(5000, 1, false);
    telemetry.look(both);
    telemetry.follow([ana], 5000);
    expect(telemetry.report()).toMatchObject({ frames: { count: 0 }, scripts: { count: 1 }, dropped: 0, walking: 1, mostWalking: 1, arrived: 0, collisions: 0 });
    expect(telemetry.report().closest).toBeCloseTo(0.2, 9);
  });

  // The two share no code: one looks at the trips as they were planned, the other at frames.
  it('are found as close to each other in the frames of TC-UI-02 as in the plan of it', { timeout: 30_000 }, () => {
    const floor = tcUi02Floor(12);
    const control = new WalkController();
    control.setFloor(floor.layout, floor.places, 0);
    for (let i = 0; i < 12; i++) control.add(walkTo(`p${i}`, `p${(i + 5) % 12}`));
    const telemetry = new Telemetry(() => 0);
    const trips = new Map<string, Walked>();
    let now = 0;
    do {
      control.update(now);
      for (const w of control.walkers) trips.set(w.walk.agentId, { id: w.walk.agentId, trip: w.trip });
      // The plan knows of nobody who sits at their desk.
      const walkers = [...control.walkers].filter((w) => w.away > 0);
      telemetry.look(crowd(Object.fromEntries(walkers.map((w) => [w.walk.agentId, w]))));
      telemetry.follow(walkers, now);
      now += 1;
    } while (control.holds > 0 && now < 120_000);
    const { closest, ...found } = telemetry.report();
    expect(found).toMatchObject({ mostWalking: 12, walking: 0, arrived: 12, stopped: 0, collisions: 0 });
    expect(closest).toBeCloseTo(audit(floor, [...trips.values()]).closest, 2);
  });
});
