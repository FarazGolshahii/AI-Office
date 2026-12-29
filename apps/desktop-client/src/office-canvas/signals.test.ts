// @vitest-environment node
// What pulses and blinks on the floor (plan P3.9) against the CSS of the artboards, and a floor that
// sleeps for as long as nothing on it changes. The tests move the clock.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VISIBLE_STATES, type VisibleState } from '../design/status';
import { cubicBezier } from './easing';
import { officeScene } from './fixtures';
import { floorModel, type FloorModel } from './floorModel';
import { BLINK_MS, BLINKS, burstAt, LED_MS, PULSE_MS, Signals, SignalTicker } from './signals';
import { random, repoFile } from './testing';

/** The artboard's team. These are like this and everybody else is idle. */
function office(states: Readonly<Record<string, VisibleState>> = {}, over: Partial<FloorModel> = {}): FloorModel {
  const model = floorModel(officeScene('done'), { mode: 'day', perspective: 'iso', selectedId: null, reducedMotion: false });
  return { ...model, runnersBusy: 0, people: model.people.map((p) => ({ ...p, state: states[p.id] ?? 'idle' })), ...over };
}

/**
 * An animation in the CSS of an artboard, as a browser plays it: all numbers of its property, `ms`
 * after it began.
 */
function animation(artboard: string, name: string) {
  const css = repoFile(`design/${artboard}.dc.html`);
  const [, keyframes] = new RegExp(`@keyframes ${name}\\{((?:[^{}]*\\{[^{}]*\\})+)\\}`).exec(css)!;
  const [, seconds, curve, times] = new RegExp(`animation:${name} ([\\d.]+)s (\\S+) (infinite|\\d+)`).exec(css)!;
  const [x1, y1, x2, y2] = curve === 'ease-in-out' ? [0.42, 0, 0.58, 1] : curve.match(/-?[\d.]+/g)!.map(Number);
  const ease = cubicBezier(x1, y1, x2, y2);
  const frames = [...keyframes.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .flatMap(([, offsets, value]) => offsets.split(',').map((offset) => ({ at: parseFloat(offset) / 100, numbers: value.match(/[\d.]+/g)!.map(Number) })))
    .sort((a, b) => a.at - b.at);
  const period = Number(seconds) * 1000;
  return {
    period,
    times: times === 'infinite' ? Infinity : Number(times),
    at: (ms: number): number[] => {
      const share = (ms % period) / period;
      const i = frames.findIndex((f, n) => share >= f.at && share < frames[n + 1].at);
      const [from, to] = [frames[i], frames[i + 1]];
      // The curve is for each part of an animation, not for the whole of it.
      const eased = ease((share - from.at) / (to.at - from.at));
      return from.numbers.map((n, k) => n + (to.numbers[k] - n) * eased);
    },
  };
}

/** Both work out their curves by approximation. */
const differ = (a: number, b: number, by = 0) => Math.abs(a - b) > by + 1e-6;
/**
 * How far off a signal may be that changes in steps: half a step, and as far as it gets in half a
 * ms.
 */
const RING_OFF = 1 / 80 + 0.002;
const LED_OFF = 0.7 / 28 + 0.001;

/**
 * Goes through the first `ms` one by one and gives those in which something looks different. That
 * has to be each time when it was announced, and only then.
 */
function changesOf(signals: Signals, ms: number, look: () => unknown): number[] {
  const [found, wrong]: number[][] = [[], []];
  let [before, due] = ['', 0];
  for (let now = 0; now < ms; now++) {
    const next = signals.update(now);
    const seen = JSON.stringify(look());
    if (seen !== before) found.push(now);
    if ((seen !== before) !== (now === due)) wrong.push(now);
    [before, due] = [seen, next];
  }
  expect(wrong).toEqual([]);
  return found;
}
/** How many frames it takes to draw these, on a screen that has 60 a second. */
const framesFor = (changes: readonly number[]) => new Set(changes.map((ms) => Math.ceil(ms / (1000 / 60)))).size;
/** The last dark moments of a light that is sampled every ms: after each it gets brighter again. */
function flashes(levels: readonly number[]): number[] {
  let fading = false;
  return levels.flatMap((level, i) => {
    const change = level - (levels[i - 1] ?? level);
    const flash = fading && change > 0;
    if (change !== 0) fading = change < 0;
    return flash ? [i - 1] : [];
  });
}
/** The most of these moments that any one second has. */
const inOneSecond = (moments: readonly number[]) => Math.max(0, ...moments.map((from) => moments.filter((m) => m >= from && m < from + 1000).length));

describe('the pulse of whoever is working', () => {
  const pulse = animation('DS-Layout', 'oc-pulse');

  it('is DS-Layout’s: a ring that grows for 70 % of 1.6 s and fades', () => {
    expect([PULSE_MS, pulse.period, pulse.times]).toEqual([1600, 1600, Infinity]);
    const signals = new Signals(0);
    signals.show(office({ omar: 'working' }), 0);
    const wrong: string[] = [];
    for (let now = 0; now < 3 * PULSE_MS; now++) {
      signals.update(now);
      const { width, opacity } = signals.ring;
      const [, , , spread, , , , alpha] = pulse.at(now);
      // As long as it has no width to speak of, and once it has faded, there is nothing to be seen.
      const none = differ(spread, 0, 10 * RING_OFF) && differ(alpha, 0, 0.45 * RING_OFF);
      if (opacity > 0 ? differ(opacity, alpha, 0.45 * RING_OFF) || differ(width, spread, 10 * RING_OFF) : none) wrong.push(`${now}: ${width} px ${opacity}, not ${spread} px ${alpha}`);
    }
    expect(wrong).toEqual([]);
  });

  // TC-UI-01: people work all the time, and the page has other things to do than to draw that.
  it('grows by a quarter of a px at a time, which takes less than half of the frames', () => {
    const signals = new Signals(0);
    signals.show(office({ omar: 'working' }), 0);
    const changes = changesOf(signals, 3 * PULSE_MS, () => (signals.ring.opacity > 0 ? signals.ring : null));
    const widths = changes.slice(1, 41).map((now) => (signals.update(now), signals.ring.width));
    expect(widths).toEqual(Array.from({ length: 40 }, (_, i) => expect.closeTo((i + 1) / 4, 9)));
    expect(changes).toHaveLength(1 + 3 * 40);
    expect(framesFor(changes) / 3).toBeLessThan(0.5 * (1120 / 16.7));
  });

  it('is there while anybody works, and only then', () => {
    const signals = new Signals(0);
    signals.show(office(), 0);
    const pulses = (states: Record<string, VisibleState>) => {
      signals.show(office(states), 100);
      signals.update(100);
      return signals.ring.opacity > 0;
    };
    for (const state of VISIBLE_STATES) expect(pulses({ kai: state }), state).toBe(state === 'working');
    expect(pulses({ kai: 'working', mia: 'working', theo: 'paused' })).toBe(true);
    expect(pulses({})).toBe(false);
  });
});

describe('the beacon of whoever is stuck', () => {
  const beacon = animation('DS-Layout', 'oc-beacon');

  it('is DS-Layout’s: three blinks of a second each, and then it stays on', () => {
    expect([BLINK_MS, BLINKS]).toEqual([beacon.period, beacon.times]);
    const signals = new Signals(0);
    signals.show(office({ ravi: 'error' }), 5_300);
    const levels: number[] = [];
    const wrong: number[] = [];
    for (let ms = 0; ms < 60_000; ms++) {
      const due = signals.update(5_300 + ms);
      levels.push(signals.beacon('ravi'));
      const blinks = ms < beacon.times * beacon.period;
      if (differ(levels[ms], blinks ? beacon.at(ms)[0] : 1) || due !== (blinks ? 5_300 + ms : Infinity)) wrong.push(ms);
    }
    expect(wrong).toEqual([]);
    expect(flashes(levels)).toEqual([500, 1500, 2500]);
  });

  it('does not blink again for news about others, but does when they get stuck once more', () => {
    const signals = new Signals(0);
    const level = (states: Record<string, VisibleState>, now: number) => {
      signals.show(office(states), now);
      signals.update(now);
      return signals.beacon('ravi');
    };
    expect(level({ ravi: 'error' }, 0)).toBe(1);
    expect(level({ ravi: 'error', kai: 'working' }, 500)).toBeCloseTo(0.35, 9);
    expect(level({ ravi: 'error' }, 3500)).toBe(1);
    expect(level({ ravi: 'error', kai: 'working' }, 4500)).toBe(1);
    level({ ravi: 'working' }, 5000);
    expect(level({ ravi: 'error' }, 6000)).toBe(1);
    expect(level({ ravi: 'error' }, 6500)).toBeCloseTo(0.35, 9);
  });

  it('begins on the beat of the others', () => {
    const signals = new Signals(0);
    signals.show(office({ ravi: 'error' }), 1000);
    signals.update(1000);
    signals.show(office({ ravi: 'error', kai: 'error' }), 1200);
    signals.update(1200);
    expect([signals.beacon('ravi') < 1, signals.beacon('kai')]).toEqual([true, 1]);
    signals.update(2300);
    expect(signals.beacon('kai')).toBe(signals.beacon('ravi'));
    expect(signals.beacon('kai')).toBeLessThan(1);
    // Ravi's are over, Kai has one left, and Mia joins him in it although Ravi is well again.
    signals.show(office({ kai: 'error', mia: 'error' }), 4000);
    signals.update(4100);
    expect([signals.beacon('ravi'), signals.beacon('mia')]).toEqual([1, signals.beacon('kai')]);
    expect(signals.beacon('mia')).toBeLessThan(1);
    // Kai has just been helped: the next one still waits for the beat.
    signals.show(office({}), 6900);
    signals.show(office({ lena: 'error' }), 6950);
    expect(signals.update(6950)).toBe(7000);
    // Nobody blinks any more: this one begins at once.
    signals.show(office({}), 9000);
    signals.show(office({ sara: 'error' }), 20_123);
    expect(signals.update(20_123)).toBe(20_123);
    signals.update(20_623);
    expect(signals.beacon('sara')).toBeCloseTo(0.35, 9);
  });

  // Rings and lights are on the canvas. In the plan there is only the sign over a desk.
  it('blinks as it does without them, and then nothing comes any more', () => {
    const [alone, all] = [new Signals(0), new Signals(0)];
    for (const signals of [alone, all]) signals.show(office({ ravi: 'error', kai: 'working' }, { runnersBusy: 2 }), 5_300);
    const wrong: number[] = [];
    for (let ms = 0; ms < 10_000; ms++) {
      const due = alone.blink(5_300 + ms);
      all.update(5_300 + ms);
      if (alone.beacon('ravi') !== all.beacon('ravi') || due !== (ms < BLINKS * BLINK_MS ? 5_300 + ms : Infinity)) wrong.push(ms);
    }
    expect(wrong).toEqual([]);
    // Whoever gets stuck later begins on time.
    alone.show(office({ ravi: 'error', kai: 'error' }), 20_000);
    expect([alone.blink(20_000), alone.blink(20_500), alone.beacon('kai')]).toEqual([20_000, 20_500, expect.closeTo(0.35, 9)]);
    // With reduced motion it is on.
    alone.show(office({ ravi: 'error', kai: 'error' }, { reducedMotion: true }), 20_600);
    expect([alone.blink(20_600), alone.beacon('kai')]).toEqual([Infinity, 1]);
  });

  it('stays on when somebody sets the clock back', () => {
    const signals = new Signals(0);
    signals.show(office({ ravi: 'error' }), 3_600_000);
    signals.update(3_600_500);
    expect(signals.beacon('ravi')).toBeLessThan(1);
    expect(signals.update(500)).toBe(Infinity);
    expect(signals.beacon('ravi')).toBe(1);
    // Whoever gets stuck by the new time blinks as ever.
    signals.show(office({ ravi: 'error', kai: 'error' }), 700);
    const start = signals.update(700);
    expect(start).toBeLessThan(700 + BLINK_MS);
    signals.update(start + 500);
    expect([signals.beacon('ravi'), +signals.beacon('kai').toFixed(9)]).toEqual([1, 0.35]);
  });
});

describe('the lights of the racks', () => {
  const led = animation('Office-Iso', 'oi-blink');

  it('blink like Office-Iso’s while a build runs, and only then', () => {
    expect([LED_MS, led.times]).toEqual([led.period, Infinity]);
    const signals = new Signals(0);
    signals.show(office({}, { runnersBusy: 1 }), 0);
    const wrong: number[] = [];
    for (let now = 0; now < 3 * LED_MS; now++) {
      signals.update(now);
      if (differ(signals.leds, led.at(now)[0], LED_OFF)) wrong.push(now);
    }
    expect(wrong).toEqual([]);
    // Dark and bright come all the way.
    const changes = changesOf(signals, 3 * LED_MS, () => signals.leds);
    const levels = new Set(changes.map((now) => (signals.update(now), +signals.leds.toFixed(9))));
    expect([Math.min(...levels), Math.max(...levels), levels.size]).toEqual([0.3, 1, 15]);
    expect(changes).toHaveLength(1 + 3 * 28);
    signals.show(office(), 700);
    expect([signals.update(700), signals.leds]).toEqual([Infinity, 1]);
  });
});

// The baselines of whole screens show an office at a time of today's.
describe('pulses and lights', () => {
  const DAY = 24 * 60 * 60_000;
  const at = Date.UTC(2026, 0, 5, 14, 10, 30);
  const busy = office({ kai: 'working' }, { runnersBusy: 1 });
  /** How both look every 10 ms from `at` on, and how long each picture is the last one. */
  const seen = (signals: Signals, from: number) =>
    Array.from({ length: 2 * PULSE_MS }, (_, i) => {
      const due = signals.update(from + 10 * i);
      return [signals.leds, signals.ring.width, signals.ring.opacity, due - from];
    });
  const opened = (now: number, model = busy) => {
    const signals = new Signals(now);
    signals.show(model, now);
    return signals;
  };

  it('look the same at the same time of every day, although a day is no multiple of what the lights take', () => {
    expect(DAY % LED_MS).not.toBe(0);
    const first = seen(opened(at), at);
    for (let day = 1; day <= 7; day++) expect(seen(opened(at + day * DAY), at + day * DAY)).toEqual(first);
    // They begin with all their light, and without a ring.
    expect(first[0].slice(0, 3)).toEqual([1, 0, 0]);
  });

  it('follow from the clock, whatever was drawn before and whatever there was to see', () => {
    const later = at + 50_730;
    const always = opened(at);
    seen(always, at);
    const expected = seen(always, later);
    // Nobody looked, everything stood still, nobody worked, or there was the plan of the office.
    const still = opened(at, { ...busy, reducedMotion: true });
    still.update(at + 300);
    const idle = opened(at, office());
    idle.update(at + 300);
    const plan = opened(at);
    plan.blink(at + 300);
    for (const signals of [opened(at), still, idle, plan]) {
      signals.show(busy, later);
      expect(seen(signals, later)).toEqual(expected);
    }
  });

  it('go on when somebody sets the clock back', () => {
    const signals = opened(at);
    // A whole number of both later or earlier everything is the same.
    const both = LED_MS * PULSE_MS;
    expect(seen(signals, at - both)).toEqual(seen(signals, at + both));
    // Before the start as well there is always something to come.
    for (const [, , , due] of seen(signals, at - both)) expect(due).toBeGreaterThan(0);
  });
});

describe('the burst of a packet', () => {
  it('starts at the packet, slows down on its way out and is gone at the end', () => {
    expect([burstAt(0), burstAt(1)]).toEqual([
      { reach: 0, opacity: 1 },
      { reach: 1, opacity: 0 },
    ]);
    const steps = Array.from({ length: 101 }, (_, i) => burstAt(i / 100));
    expect(steps.slice(1).every(({ reach, opacity }, i) => reach > steps[i].reach && opacity < steps[i].opacity)).toBe(true);
    // Halfway through they are nearly there, and most of them is still to be seen.
    expect(steps[50].reach).toBeGreaterThan(0.85);
    expect(steps[50].opacity).toBeGreaterThan(0.65);
  });
});

// Plan P3.9 and WCAG 2.3.1: "never more than 3 flashes a second". DS-Layout: "Nothing ever flashes
// more than three times a second."
describe('all signals together', () => {
  it('flash three times a second at most, and all beacons once, whoever gets stuck when', { timeout: 30_000 }, () => {
    // Omar works and a build runs all the time: rings and rack lights flash as often as they can.
    const ids = office().people.map((p) => p.id).filter((id) => id !== 'omar');
    let blinks = 0;
    for (const seed of [1, 2, 3, 4]) {
      const next = random(seed);
      const signals = new Signals(0);
      const states: Record<string, VisibleState> = { omar: 'working' };
      const levels: Record<string, number[]> = { ring: [], leds: [], ...Object.fromEntries(ids.map((id) => [id, []])) };
      let news = 0;
      for (let now = 0; now < 60_000; now++) {
        if (now >= news) {
          // Sometimes one thing after the other, sometimes a quiet while.
          news = now + 1 + Math.floor(next() * (next() < 0.7 ? 400 : 6000));
          states[ids[Math.floor(next() * ids.length)]] = VISIBLE_STATES[Math.floor(next() * VISIBLE_STATES.length)];
          signals.show(office(states, { runnersBusy: 1 + Math.floor(next() * 2) }), now);
        }
        signals.update(now);
        levels.ring.push(signals.ring.opacity);
        levels.leds.push(signals.leds);
        // There is no light over a desk that is all right.
        for (const id of ids) levels[id].push(states[id] === 'error' ? signals.beacon(id) : NaN);
      }
      // Beacons that blink together are one flash.
      const beacons = [...new Set(ids.flatMap((id) => flashes(levels[id])))];
      expect(inOneSecond(beacons)).toBe(1);
      expect(inOneSecond([...beacons, ...flashes(levels.ring), ...flashes(levels.leds)])).toBe(3);
      blinks += beacons.length;
    }
    expect(blinks).toBeGreaterThan(60);
  });
});

/** A floor in small: 60 frames a second at most, and only those that somebody asks for. */
class TinyFloor {
  readonly signals = new Signals(Date.now());
  /** When there was a frame. */
  readonly frames: number[] = [];
  private wanted = false;
  private readonly ticker = new SignalTicker(() => (this.wanted = true));

  show(model: FloorModel): void {
    this.signals.show(model, Date.now());
    this.ticker.next(0);
  }

  /** Lets time go by. Gives how many frames there were in it. */
  run(ms: number): number {
    const before = this.frames.length;
    for (const end = Date.now() + ms; Date.now() < end; ) {
      vi.advanceTimersByTime(16);
      if (!this.wanted) continue;
      this.wanted = false;
      const now = Date.now();
      this.frames.push(now);
      this.ticker.next(this.signals.update(now) - now);
    }
    return this.frames.length - before;
  }
}

describe('sleep', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1600 * 1000 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is all there is in an idle office: one frame for each change, then no frame and no timer', () => {
    const floor = new TinyFloor();
    floor.show(office());
    expect(floor.run(3_600_000)).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    const changes: Record<string, VisibleState>[] = [{ kai: 'paused' }, { mia: 'waiting' }, {}];
    for (const states of changes) {
      floor.show(office(states));
      expect(floor.run(60_000)).toBe(1);
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it('ends with the next frame when something changes, also in the middle of a rest', () => {
    const floor = new TinyFloor();
    floor.show(office());
    floor.run(10_000);
    floor.show(office({ kai: 'working' }));
    floor.run(16);
    expect(floor.frames[floor.frames.length - 1]).toBe(Date.now());
    expect(floor.signals.ring.opacity).toBeGreaterThan(0);
    // Between two pulses.
    floor.run(PULSE_MS - (Date.now() % PULSE_MS) - 200);
    expect([floor.run(48), vi.getTimerCount()]).toEqual([0, 1]);
    floor.show(office({ kai: 'working', ravi: 'error' }));
    expect(vi.getTimerCount()).toBe(0);
    expect(floor.run(48)).toBe(3);
  });

  it('comes between two pulses, every 1.6 s, and again and again while a ring grows', () => {
    const floor = new TinyFloor();
    floor.show(office({ kai: 'working' }));
    // Up to the last frame before the next pulse.
    floor.run(PULSE_MS - 16);
    for (let n = 0; n < 5; n++) {
      const frames = floor.run(PULSE_MS);
      expect(frames).toBeGreaterThan(20);
      expect(frames).toBeLessThan(35);
      // The last of them takes the ring away, and then there is none for 40 % of the time.
      expect(Date.now() - floor.frames[floor.frames.length - 1]).toBeGreaterThan(0.4 * PULSE_MS);
      expect([floor.signals.ring.opacity, vi.getTimerCount()]).toEqual([0, 1]);
    }
  });

  it('comes after three blinks for whoever is stuck, however long they are', () => {
    const floor = new TinyFloor();
    floor.show(office({ ravi: 'error' }));
    const frames = floor.run(BLINKS * BLINK_MS + 32);
    expect(frames).toBeGreaterThan(180);
    expect(floor.run(3_600_000)).toBe(0);
    expect([floor.signals.beacon('ravi'), vi.getTimerCount()]).toEqual([1, 0]);
  });

  it('waits for the last build, and for nothing else on the racks', () => {
    const floor = new TinyFloor();
    floor.show(office({}, { runnersBusy: 2 }));
    expect(floor.run(10 * LED_MS)).toBe(1 + 10 * 28);
    floor.show(office({}, { runnersBusy: 0 }));
    expect([floor.run(10_000), floor.signals.leds, vi.getTimerCount()]).toEqual([1, 1, 0]);
  });

  // DS-Layout: "With reduced motion on, (…) pulses become a static ring, and the beacon stays solid."
  it('is never interrupted by a signal with reduced motion: rings stand still, beacons and lights stay on', () => {
    const busy = { kai: 'working', mia: 'working', ravi: 'error' } as const;
    const floor = new TinyFloor();
    floor.show(office(busy, { runnersBusy: 2, reducedMotion: true }));
    expect([floor.run(60_000), vi.getTimerCount()]).toEqual([1, 0]);
    const { ring, leds } = floor.signals;
    expect(Math.min(ring.width, ring.opacity)).toBeGreaterThan(0);
    expect([leds, floor.signals.beacon('ravi')]).toEqual([1, 1]);
    // Nobody works: no ring.
    floor.show(office({ ravi: 'error' }, { reducedMotion: true }));
    expect([floor.run(1000), floor.signals.ring.opacity]).toEqual([1, 0]);
    // Turned on in the middle of a blink it ends that, and turned off again it does not bring it
    // back.
    floor.show(office({ sara: 'error' }));
    floor.run(500);
    expect(floor.signals.beacon('sara')).toBeLessThan(0.5);
    for (const reducedMotion of [true, false]) {
      floor.show(office({ sara: 'error' }, { reducedMotion }));
      expect([floor.run(1000), floor.signals.beacon('sara')]).toEqual([1, 1]);
    }
  });
});

describe('SignalTicker', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks for one frame when it is due, and what it was told last counts', () => {
    const requestFrame = vi.fn();
    const ticker = new SignalTicker(requestFrame);
    // The next frame is there in time for this: no timer could be more exact.
    ticker.next(16);
    expect([requestFrame.mock.calls.length, vi.getTimerCount()]).toEqual([1, 0]);
    requestFrame.mockClear();
    ticker.next(300);
    ticker.next(500);
    vi.advanceTimersByTime(499);
    expect(requestFrame).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(requestFrame).toHaveBeenCalledOnce();
    ticker.next(300);
    ticker.next(0);
    expect([requestFrame.mock.calls.length, vi.getTimerCount()]).toEqual([2, 0]);
    ticker.next(300);
    ticker.next(Infinity);
    vi.advanceTimersByTime(10_000);
    expect([requestFrame.mock.calls.length, vi.getTimerCount()]).toEqual([2, 0]);
  });
});
