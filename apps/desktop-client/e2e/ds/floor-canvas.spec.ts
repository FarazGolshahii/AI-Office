// The life of the floor's canvas in a real browser with the real PixiJS (plan P3.1, P3.3, P3.4, P3.9):
// which renderer runs, under which policy, when it draws, when it builds its room, and that neither
// it nor anybody who walks there leaves anything behind.

import type { Locator, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { PULSE_MS } from '../../src/office-canvas/signals';
import { frames, goTo } from '../support/app';
import { ANY_GRAPHICS, choose, FLOOR, openFloor, settled, stageOf } from '../support/floor';
import { countGpu, type GpuCounts } from '../support/gpu';
import { expect, test } from '../support/test';

test.use({ launchOptions: ANY_GRAPHICS });

/** Another page of the same app. */
const ELSEWHERE = '/__ds/foundations';

/** What a page keeps, without the counts that only ever grow. */
const kept = ({ contexts, webgl1Contexts, objects, memory, listeners, observers }: GpuCounts) => ({
  contexts,
  webgl1Contexts,
  objects,
  memory,
  listeners,
  observers,
});

/** How often the floor has built its room. */
const builds = async (stage: Locator) => Number(await stage.getAttribute('data-builds'));

/** Moments of the floor's life, and what its page says in each: PixiJS starts, the room is being built, all is there. */
const MOMENTS = [
  ['[data-state="starting"]', { state: 'starting' }],
  ['[data-pending="true"]', { state: 'ready', pending: 'true', builds: '0' }],
  ['[data-builds="1"]', { state: 'ready', pending: 'false', builds: '1' }],
] as const;

/** Chrome does not paint the gradient behind the canvas in quite the same colours every time. */
const onWhite = (stage: Locator) => stage.evaluate((el) => Object.assign((el as HTMLElement).style, { background: 'white' }));

/** In the page: opens the floor, leaves it the moment `selector` finds it, and gives what it said then. */
async function visit([floor, selector, elsewhere]: string[]): Promise<Record<string, string | undefined>> {
  const go = (route: string) => {
    location.hash = route;
    // The browser reports the change a little later. PixiJS could be ready by then.
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  };
  go(floor);
  const stage = await new Promise<HTMLElement>((found) => {
    const look = () => {
      const el = document.querySelector<HTMLElement>(selector);
      if (!el) return;
      observer.disconnect();
      found(el);
    };
    const observer = new MutationObserver(look);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state', 'data-pending', 'data-builds'] });
  });
  go(elsewhere);
  while (stage.isConnected) await new Promise((r) => setTimeout(r));
  return { ...stage.dataset };
}

test('runs on WebGL2 under the content policy of the packaged app', async ({ page }) => {
  // The policy of development builds: the same, plus the dev server the page comes from.
  const conf = JSON.parse(readFileSync(new URL('../../src-tauri/tauri.conf.json', import.meta.url), 'utf8')) as { app: { security: { devCsp: Record<string, string> } } };
  const policy = Object.entries(conf.app.security.devCsp)
    .map(([name, sources]) => `${name} ${sources}`)
    .join('; ');
  await page.route('http://localhost:1420/', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': policy } });
  });
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { __violations: seen });
    document.addEventListener('securitypolicyviolation', (e) => seen.push(`${e.effectiveDirective} ${e.blockedURI}`));
  });
  const counts = await countGpu(page);
  const stage = await openFloor(page);
  const canvas = stage.locator('canvas');
  expect(await canvas.evaluate((c: HTMLCanvasElement) => !!c.getContext('webgl2'))).toBe(true);
  expect((await counts()).webgl1Contexts).toBe(0);
  const violations = () => page.evaluate(() => [...(window as unknown as { __violations: string[] }).__violations]);
  expect(await violations()).toEqual([]);
  // The policy is really in force: generated code is refused, and noticed.
  const refused = await page.evaluate(
    () =>
      new Promise<boolean>((done) => {
        setTimeout(() => {
          try {
            new Function('return 1')();
            done(false);
          } catch {
            done(true);
          }
        });
      }),
  );
  expect(refused).toBe(true);
  await expect.poll(violations).toEqual(['script-src eval']);
});

// Plan P3.9: "Ticker sleeps (0 frames rendered) when the office is completely idle, and wakes
// immediately on state changes."
test('asks for no frame while nothing moves, and draws a change in the very next one', async ({ page }) => {
  const counts = await countGpu(page);
  await openFloor(page);
  const before = await counts();
  expect(before.draws).toBeGreaterThan(0);
  await page.waitForTimeout(2000);
  expect(await counts()).toEqual(before);
  const live = page.getByRole('group', { name: 'Scene' }).getByRole('button', { name: 'Live' });
  const waited = await live.evaluate(async (button: HTMLButtonElement) => {
    const { draws } = window.__gpu();
    button.click();
    let n = 0;
    do {
      await new Promise((r) => requestAnimationFrame(r));
      n++;
    } while (window.__gpu().draws === draws && n < 120);
    return n;
  });
  expect(waited).toBe(1);
});

/** How many animation frames the page asks for during the next `n`. */
const framesAskedFor = (page: Page, n: number) =>
  page.evaluate(async (n) => {
    const { frames } = window.__gpu();
    for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r));
    // Without the ones this itself has asked for.
    return window.__gpu().frames - frames - n;
  }, n);

/** In which frames of the next `ms` the floor is drawn, by their times. */
const drawnDuring = (page: Page, ms: number) =>
  page.evaluate(async (ms) => {
    const channel = new MessageChannel();
    const afterRaf = () =>
      new Promise<void>((r) => {
        channel.port1.onmessage = () => r();
        channel.port2.postMessage(null);
      });
    try {
      const times: number[] = [];
      let { draws } = window.__gpu();
      for (const end = performance.now() + ms; performance.now() < end; ) {
        const now = await new Promise<number>((r) => requestAnimationFrame(r));
        await afterRaf();
        if (window.__gpu().draws > draws) times.push(now);
        ({ draws } = window.__gpu());
      }
      return times;
    } finally {
      channel.port1.close();
      channel.port2.close();
    }
  }, ms);

// Plan P3.9: "One shared scheduler drives all animations (zero scattered `setInterval` or multiple
// `requestAnimationFrame` loops)."
test('runs one loop for everything that moves, and none between two pulses', async ({ page }) => {
  await countGpu(page);
  await openFloor(page);
  await choose(page, 'Scene', 'Live');
  await choose(page, 'Builds running', '2');
  await choose(page, 'Send out', 'Twelve');
  await choose(page, 'Zoom', 'In');
  const busy = await framesAskedFor(page, 60);
  expect(busy).toBeGreaterThan(55);
  expect(busy).toBeLessThanOrEqual(61);
  // Omar and three others go on working. After a while everybody is home and Ravi's beacon has blinked.
  await choose(page, 'Scene', 'Live');
  await choose(page, 'Builds running', '0');
  await page.waitForTimeout(3500);
  const drawn = await drawnDuring(page, 3 * PULSE_MS);
  const rests = drawn.slice(1).filter((time, i) => time - drawn[i] > 0.2 * PULSE_MS);
  expect(drawn.length).toBeGreaterThan(20);
  expect(rests.length).toBeGreaterThanOrEqual(2);
  expect(rests.length).toBeLessThanOrEqual(3);
  await choose(page, 'Scene', 'Done');
  expect(await framesAskedFor(page, 60)).toBe(0);
});

// Plan P3.3: "Static geometry is cached and NOT redrawn every animation frame."
test('draws the room from one texture: a move of the camera sends nothing to the graphics card', async ({ page }) => {
  const counts = await countGpu(page);
  const stage = await openFloor(page);
  const before = await counts();
  await choose(page, 'Zoom', 'In');
  await page.waitForTimeout(400);
  const after = await counts();
  // One draw call for each frame of the 240 ms it takes (SwiftShader may render as few as 2 frames under parallel load).
  expect(after.draws - before.draws).toBeGreaterThanOrEqual(2);
  expect(after.draws - before.draws).toBeLessThanOrEqual(17);
  expect(after.uploads - before.uploads).toBe(0);
  expect(await builds(stage)).toBe(1);
  // And then it rests.
  await page.waitForTimeout(500);
  expect(await counts()).toEqual(after);
});

// Plan P3.3: "rebuilt only when layout or theme changes", "Rack LEDs reflect `runners_busy` without
// rebuilding the static wall/floor cache", "Rebuilds cleanly on theme toggle (…), wing expansion".
test('builds the room once for each change of it, for nothing else, and keeps nothing of the old one', async ({ page }) => {
  const counts = await countGpu(page);
  const stage = await openFloor(page);
  const [first, picture] = [await counts(), await stage.screenshot()];
  const built = async (group: string, button: string) => {
    const before = await builds(stage);
    await choose(page, group, button);
    return (await builds(stage)) - before;
  };
  for (const [group, button] of [
    ['Scene', 'Done'],
    ['Scene', 'Kickoff'],
    ['Selected', 'Kai'],
    ['Selected', 'Nobody'],
    ['Builds running', '2'],
    ['Builds running', '0'],
    ['Theme', 'Day'],
    ['People', '8'],
  ]) {
    expect(await built(group, button), `${group}: ${button}`).toBe(0);
  }
  for (let round = 0; round < 3; round++) {
    for (const [group, button] of [
      ['Theme', 'Night'],
      ['People', '16'],
      ['Theme', 'Day'],
      ['People', '32'],
      ['People', '8'],
    ]) {
      expect(await built(group, button), `${group}: ${button}`).toBe(1);
    }
  }
  expect(kept(await counts())).toEqual(kept(first));
  expect((await stage.screenshot()).equals(picture)).toBe(true);
});

// Plan P3.1: "render on demand", "zero leaked textures or listeners".
test('people walk by the office’s clock, and are home again as if they had never left', async ({ page }) => {
  let now = Date.UTC(2026, 0, 5, 9);
  await page.clock.setFixedTime(now);
  const counts = await countGpu(page);
  const stage = await openFloor(page);
  await onWhite(stage);
  await choose(page, 'People', '16');
  await choose(page, 'Scene', 'Done');
  const picture = await stage.screenshot();

  /** How much the floor draws by itself in a tenth of a second. */
  const drawnMeanwhile = async () => {
    const { draws } = await counts();
    await page.waitForTimeout(100);
    return (await counts()).draws - draws;
  };
  /** Moves the clock on, and waits until the floor has noticed. While they all stand still it does so a little later, and once they are home never. */
  const goOn = async () => {
    const before = await counts();
    await page.clock.setFixedTime((now += 700));
    for (let i = 0; i < 30; i++) {
      if ((await counts()).frames > before.frames) return true;
      await page.waitForTimeout(100);
    }
    return false;
  };
  const sendTwelve = async () => {
    await choose(page, 'Send out', 'Twelve');
    let steps = 0;
    while (await goOn()) {
      await frames(page);
      // The clock stands still: they are ready to go on, but there is nothing new to draw.
      expect(await drawnMeanwhile()).toBe(0);
      if (++steps === 5) expect((await stage.screenshot()).equals(picture)).toBe(false);
    }
    expect(steps).toBeGreaterThan(10);
    expect((await stage.screenshot()).equals(picture)).toBe(true);
    return kept(await counts());
  };
  const first = await sendTwelve();
  expect(await sendTwelve()).toEqual(first);
  expect(await builds(stage)).toBe(2);
});

test('keeps to the size of its container and is never shown empty', async ({ page }) => {
  const counts = await countGpu(page);
  const stage = await openFloor(page);
  const canvas = stage.locator('canvas');
  for (const [width, height] of [
    [934, 624],
    [1200, 500],
    [600, 640],
    [320, 300],
  ]) {
    await stage.evaluate((el, size) => Object.assign((el as HTMLElement).style, { width: `${size[0]}px`, height: `${size[1]}px` }), [width, height]);
    await frames(page);
    expect(await canvas.evaluate((c: HTMLCanvasElement) => [c.width, c.height, c.clientWidth, c.clientHeight])).toEqual([width, height, width, height]);
  }
  // Sizes that change in every frame, as when a window is dragged by its corner.
  await stage.evaluate(async (el) => {
    for (let i = 0; i < 40; i++) {
      (el as HTMLElement).style.width = `${500 + i * 7}px`;
      await new Promise((r) => requestAnimationFrame(r));
    }
  });
  await frames(page);
  expect((await counts()).blanks).toBe(0);
  expect(await builds(stage)).toBe(1);
});

test('comes back as it was after the graphics context was lost', async ({ page }) => {
  const counts = await countGpu(page);
  const stage = await openFloor(page);
  await onWhite(stage);
  const keepDrawing = page.getByRole('button', { name: 'Keep drawing' });
  await frames(page);
  const before = await stage.screenshot();
  const beforeCounts = await counts();
  expect(beforeCounts.webgl1Contexts).toBe(0);
  const context = await stage.locator('canvas').evaluateHandle((c: HTMLCanvasElement) => c.getContext('webgl2')!.getExtension('WEBGL_lose_context')!);
  for (let i = 1; i <= 5; i++) {
    // Only animate on the first cycle so SwiftShader isn't blasted at 60 FPS across repeated screenshots.
    const animating = i === 1;
    if (animating) {
      await keepDrawing.click();
      await frames(page);
    }
    await context.evaluate((c) => c.loseContext());
    await expect(stage).toHaveAttribute('data-state', 'lost');
    if (animating) {
      const pausedDraws = (await counts()).draws;
      await page.waitForTimeout(150);
      expect((await counts()).draws).toBe(pausedDraws);
    }
    await context.evaluate((c) => c.restoreContext());
    await settled(page);
    expect(await builds(stage)).toBe(1 + i);
    if (animating) {
      const afterRestore = (await counts()).draws;
      await expect.poll(async () => (await counts()).draws, { intervals: [250, 500, 1000], timeout: 30_000 }).toBeGreaterThan(afterRestore);
      // Dispatch click directly so SwiftShader's active render loop cannot starve Playwright's stability/scroll wait.
      await keepDrawing.dispatchEvent('click');
      await expect(keepDrawing).toHaveAttribute('aria-pressed', 'false');
      await frames(page);
    }
    expect((await stage.screenshot()).equals(before)).toBe(true);
    const now = await counts();
    expect(now.webgl1Contexts).toBe(0);
    expect(now.objects).toBeLessThanOrEqual(beforeCounts.objects);
    expect(now.memory).toBe(beforeCounts.memory);
  }
});

interface MidBakeLossResult {
  lostMidBake: boolean;
  reason: string;
  builds: string | null;
  pending: string | null;
}

interface MidBakeLossWindow extends Window {
  __midBakeLoss?: { promise: Promise<MidBakeLossResult>; cancel: () => void };
}

test('recovers cleanly when the graphics context is lost mid-bake', async ({ page }) => {
  const counts = await countGpu(page);
  const stage = await openFloor(page);
  await choose(page, 'People', '32');
  const cleanThreeWings = await counts();
  await choose(page, 'People', '8');
  const beforeBuilds = String(await builds(stage));
  const context = await stage.locator('canvas').evaluateHandle((c: HTMLCanvasElement) => c.getContext('webgl2')!.getExtension('WEBGL_lose_context')!);
  await stage.evaluate(
    (el, { ext, before }) => {
      const win = window as MidBakeLossWindow;
      let done = false;
      let raf1: number | undefined;
      let raf2: number | undefined;
      let observer: MutationObserver | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let resolveLoss!: (result: MidBakeLossResult) => void;
      const cleanup = () => {
        observer?.disconnect();
        if (timer !== undefined) clearTimeout(timer);
        if (raf1 !== undefined) cancelAnimationFrame(raf1);
        if (raf2 !== undefined) cancelAnimationFrame(raf2);
      };
      const finish = (result: MidBakeLossResult) => {
        if (done) return;
        done = true;
        cleanup();
        resolveLoss(result);
      };
      const promise = new Promise<MidBakeLossResult>((resolve) => {
        resolveLoss = resolve;
      });
      timer = setTimeout(() => {
        finish({ lostMidBake: false, reason: 'timeout', builds: el.getAttribute('data-builds'), pending: el.getAttribute('data-pending') });
      }, 5000);
      observer = new MutationObserver(() => {
        if (el.getAttribute('data-pending') !== 'true') return;
        observer?.disconnect();
        // Wait 2 rAFs so the 1-frame deferred replacement bake enters slice 1 of Bake before losing context.
        raf1 = requestAnimationFrame(() => {
          if (el.getAttribute('data-pending') !== 'true' || el.getAttribute('data-builds') !== before) {
            finish({ lostMidBake: false, reason: 'finished-before-raf1', builds: el.getAttribute('data-builds'), pending: el.getAttribute('data-pending') });
            return;
          }
          raf2 = requestAnimationFrame(() => {
            const curBuilds = el.getAttribute('data-builds');
            const curPending = el.getAttribute('data-pending');
            if (curPending !== 'true' || curBuilds !== before) {
              finish({ lostMidBake: false, reason: 'finished-before-raf2', builds: curBuilds, pending: curPending });
              return;
            }
            ext.loseContext();
            finish({ lostMidBake: true, reason: 'lost', builds: curBuilds, pending: curPending });
          });
        });
      });
      observer.observe(el, { attributes: true, attributeFilter: ['data-pending'] });
      win.__midBakeLoss = {
        promise,
        cancel: () => finish({ lostMidBake: false, reason: 'cancelled', builds: el.getAttribute('data-builds'), pending: el.getAttribute('data-pending') }),
      };
    },
    { ext: context, before: beforeBuilds },
  );
  let lossResult: MidBakeLossResult;
  try {
    await page.getByRole('group', { name: 'People' }).getByRole('button', { name: '32', exact: true }).click();
    lossResult = await page.evaluate(() => (window as MidBakeLossWindow).__midBakeLoss!.promise);
  } finally {
    await page.evaluate(() => {
      const win = window as MidBakeLossWindow;
      win.__midBakeLoss?.cancel();
      delete win.__midBakeLoss;
    });
  }
  expect(lossResult).toEqual({ lostMidBake: true, reason: 'lost', builds: beforeBuilds, pending: 'true' });
  await expect(stage).toHaveAttribute('data-state', 'lost');
  const pausedDraws = (await counts()).draws;
  await page.waitForTimeout(100);
  expect((await counts()).draws).toBe(pausedDraws);
  await context.evaluate((c) => c.restoreContext());
  await settled(page);
  const recovered = await counts();
  expect(recovered.webgl1Contexts).toBe(0);
  expect(recovered.objects).toBeLessThanOrEqual(cleanThreeWings.objects);
  expect(recovered.memory).toBe(cleanThreeWings.memory);
});

test('recovers cleanly when the graphics context is lost mid-walk with 12 active walkers', async ({ page }) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  let now = Date.UTC(2026, 0, 5, 9);
  await page.clock.setFixedTime(now);
  const counts = await countGpu(page);
  const stage = await openFloor(page);
  await onWhite(stage);
  await choose(page, 'People', '16');
  await choose(page, 'Scene', 'Done');
  const cleanPng = await stage.screenshot();
  const goOn = async () => {
    const before = await counts();
    await page.clock.setFixedTime((now += 700));
    for (let i = 0; i < 30; i++) {
      if ((await counts()).frames > before.frames) return true;
      await page.waitForTimeout(100);
    }
    return false;
  };
  const finishWalks = async () => {
    for (let i = 0; i < 40; i++) {
      if (!(await goOn())) break;
      await frames(page);
    }
    await settled(page);
  };
  // Warm up the pooled Route render group / Graphics buffers once so object counts compare steady-state pools.
  await choose(page, 'Send out', 'Twelve');
  await finishWalks();
  const before = await counts();
  expect((await stage.screenshot()).equals(cleanPng)).toBe(true);

  await choose(page, 'Send out', 'Twelve');
  await page.clock.setFixedTime((now += 500));
  await frames(page);
  expect((await stage.screenshot()).equals(cleanPng)).toBe(false);

  const context = await stage.locator('canvas').evaluateHandle((c: HTMLCanvasElement) => c.getContext('webgl2')!.getExtension('WEBGL_lose_context')!);
  await context.evaluate((c) => c.loseContext());
  await expect(stage).toHaveAttribute('data-state', 'lost');
  const lostDraws = (await counts()).draws;
  await page.waitForTimeout(100);
  expect((await counts()).draws).toBe(lostDraws);

  await context.evaluate((c) => c.restoreContext());
  await settled(page);
  await expect(stage).toHaveAttribute('data-state', 'ready');

  // Step the clock until every walker finishes returning home cleanly.
  await finishWalks();
  expect((await stage.screenshot()).equals(cleanPng)).toBe(true);
  const after = await counts();
  expect(after.webgl1Contexts).toBe(0);
  expect(after.objects).toBeLessThanOrEqual(before.objects);
  expect(after.memory).toBe(before.memory);
  expect(pageErrors).toEqual([]);
  expect(consoleErrors.filter((e) => !e.includes('503 (Service Unavailable)'))).toEqual([]);
});

test('gives everything back when the page is left, thirty times', async ({ page }) => {
  const counts = await countGpu(page);
  await openFloor(page);
  await goTo(page, ELSEWHERE, (p) => p.locator('#fd-color'));
  const empty = kept(await counts());
  expect(empty).toMatchObject({ contexts: 0, objects: 0, memory: 0 });
  for (let i = 0; i < 30; i++) {
    const [selector, said] = MOMENTS[i % MOMENTS.length];
    expect(await page.evaluate(visit, [FLOOR, selector, ELSEWHERE])).toEqual(said);
    await expect(stageOf(page)).toHaveCount(0);
  }
  await expect.poll(async () => (await counts()).contexts).toBe(0);
  const after = await counts();
  expect(kept(after)).toEqual(empty);
  // Nothing goes on in the background either.
  await page.waitForTimeout(300);
  expect(await counts()).toEqual(after);
});
