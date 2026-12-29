// The life of the floor's canvas in a real browser with the real PixiJS (plan P3.1, P3.3, P3.4,
// P3.9): which renderer runs, under which policy, when it draws, when it builds its room, and that
// neither it nor anybody who walks there leaves anything behind.

import type { Locator, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { PULSE_MS } from '../../src/office-canvas/signals';
import { frames, goTo } from '../support/app';
import { differenceOf } from '../support/drawing';
import { ANY_GRAPHICS, choose, FLOOR, onWhite, openFloor, settled, stageOf, StillOffice } from '../support/floor';
import { countGpu, type GpuCounts } from '../support/gpu';
import { awayFromHome, expect, test, uncaughtIn } from '../support/test';

test.use({ launchOptions: ANY_GRAPHICS });

declare global {
  interface Window {
    /** How many smoothed drawings were copied into their textures, and which of them gets lost. */
    __copies: number;
    __lost?: number;
  }
}

/** Another page of the same app. */
const ELSEWHERE = '/__ds/foundations';

/** What a page keeps, without the counts that only ever grow. */
const kept = ({ contexts, objects, memory, listeners, observers }: GpuCounts) => ({ contexts, objects, memory, listeners, observers });

/** How often the floor has built its room. */
const builds = async (stage: Locator) => Number(await stage.getAttribute('data-builds'));

/**
 * Moments of the floor's life, and what its page says in each: PixiJS starts, the room is being
 * built, all is there.
 */
const MOMENTS = [
  ['[data-state="starting"]', { names: 'shown', state: 'starting' }],
  ['[data-pending="true"]', { names: 'shown', state: 'ready', pending: 'true', moving: 'false', builds: '0' }],
  ['[data-builds="1"]', { names: 'shown', state: 'ready', pending: 'false', moving: 'false', builds: '1' }],
] as const;

/**
 * In the page: opens the floor, leaves it the moment `selector` finds it, and gives what it said
 * then.
 */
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
  const stage = await openFloor(page);
  const canvas = stage.locator('canvas');
  expect(await canvas.evaluate((c: HTMLCanvasElement) => !!c.getContext('webgl2'))).toBe(true);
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

// Issue #2: "with an optional `preference` override for WebGPU testing". The app never asks for it.
test('draws the same office with WebGPU, and says so where there is none', async ({ page }) => {
  const office = await StillOffice.of(page);
  const stage = await openFloor(page);
  await onWhite(stage);
  await office.show('live', 'kai');
  const picture = await stage.screenshot();
  await page.getByRole('group', { name: 'Renderer' }).getByRole('button', { name: 'WebGPU' }).click();
  if (!(await page.evaluate(() => navigator.gpu?.requestAdapter().then(Boolean)))) {
    await expect(stage).toHaveAttribute('data-state', 'failed');
    return;
  }
  await settled(page);
  await office.show('live', 'kai');
  expect(await stage.locator('canvas').evaluate((c: HTMLCanvasElement) => !!c.getContext('webgpu'))).toBe(true);
  // It smooths some edges in another way.
  const { wrong, mean } = await differenceOf(stage, picture, await stage.screenshot());
  expect(wrong).toBeLessThan(70);
  expect(mean).toBeLessThan(0.1);
});

// Issue #10: "Ticker sleeps (0 frames rendered) when the office is completely idle, and wakes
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
    } while (window.__gpu().draws === draws);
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
    const times: number[] = [];
    let { draws } = window.__gpu();
    for (const end = performance.now() + ms; performance.now() < end; ) {
      const now = await new Promise<number>((r) => requestAnimationFrame(r));
      if (window.__gpu().draws > draws) times.push(now);
      ({ draws } = window.__gpu());
    }
    return times;
  }, ms);

// Issue #10: "One shared scheduler drives all animations (zero scattered `setInterval` or multiple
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
  // Omar and three others go on working. After a while everybody is home and Ravi's beacon has
  // blinked.
  await choose(page, 'Scene', 'Live');
  await choose(page, 'Builds running', '0');
  await page.waitForTimeout(3500);
  const drawn = await drawnDuring(page, 3 * PULSE_MS);
  const rests = drawn.slice(1).filter((time, i) => time - drawn[i] > 0.2 * PULSE_MS);
  // Several in each pulse. How many depends on the machine, and is not what this is about.
  expect(drawn.length).toBeGreaterThan(5);
  expect(rests.length).toBeGreaterThanOrEqual(2);
  expect(rests.length).toBeLessThanOrEqual(3);
  await choose(page, 'Scene', 'Done');
  expect(await framesAskedFor(page, 60)).toBe(0);
});

// TC-UI-01: while the inspector lays out new code, a frame has no room for anything else.
test('draws no pulse in a frame that somebody else has claimed', async ({ page }) => {
  await countGpu(page);
  await openFloor(page);
  await choose(page, 'Scene', 'Live');
  await choose(page, 'Builds running', '0');
  await page.waitForTimeout(3500);
  await page.addScriptTag({ type: 'module', content: "import { claimFrame } from '/src/lib/frames.ts'; window.claimFrame = claimFrame;" });
  const { claimed, drawn } = await page.evaluate(async (ms) => {
    const { claimFrame } = window as unknown as { claimFrame: () => void };
    const claimed: number[] = [];
    const drawn: number[] = [];
    let { draws } = window.__gpu();
    let frame = 0;
    /** Whether anything was drawn in the last frame, if this is the first to run in each. */
    const next = async () => {
      await new Promise((r) => requestAnimationFrame(r));
      const before = draws;
      ({ draws } = window.__gpu());
      return draws > before;
    };
    // It is the first from the moment the floor sleeps, because that asks for its frames later.
    for (let still = 0; still < 5; ) still = (await next()) ? 0 : still + 1;
    for (const end = performance.now() + ms; performance.now() < end; ) {
      if (await next()) drawn.push(frame);
      frame++;
      // When the frame is over, and never two in a row.
      setTimeout(() => {
        if (claimed[claimed.length - 1] === frame) return;
        claimed.push(frame + 1);
        claimFrame();
      });
    }
    return { claimed, drawn };
  }, 3 * PULSE_MS);
  expect(claimed.length).toBeGreaterThan(5);
  expect(drawn.length).toBeGreaterThan(5);
  expect(drawn.filter((frame) => claimed.includes(frame))).toEqual([]);
});

// Issue #6: "Static geometry is cached and NOT redrawn every animation frame."
test('draws the room from one texture: a move of the camera sends nothing to the graphics card', async ({ page }) => {
  const counts = await countGpu(page);
  const stage = await openFloor(page);
  const before = await counts();
  await choose(page, 'Zoom', 'In');
  const after = await counts();
  // One draw call for each frame of the 240 ms it takes: 15 on a screen of 60 Hz, and fewer on a slow
  // machine.
  expect(after.draws - before.draws).toBeGreaterThan(1);
  expect(after.draws - before.draws).toBeLessThanOrEqual(17);
  expect(after.uploads - before.uploads).toBe(0);
  expect(await builds(stage)).toBe(1);
  // And then it rests.
  await page.waitForTimeout(500);
  expect(await counts()).toEqual(after);
});

// Plan P3.3: "rebuilt only when the layout or theme changes". Issue #6: "Rack LEDs reflect
// `runners_busy` without rebuilding the static wall/floor cache", "Rebuilds cleanly on theme toggle
// (…), wing expansion".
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
    // At a desk of the room that is there.
    ['Team', 'Hire'],
    ['Team', 'Undo'],
  ]) {
    expect(await built(group, button), `${group}: ${button}`).toBe(0);
  }
  for (let round = 0; round < 3; round++) {
    for (const [group, button] of [
      ['Theme', 'Night'],
      ['People', '16'],
      ['Team', 'Hire'],
      ['Team', 'Undo'],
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

// Plan P3.1: "render on demand". Issue #2: "zero leaked textures or listeners".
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
  /**
   * Moves the clock on, and waits until the floor has noticed. While they all stand still it does
   * so a little later, and once they are home never.
   */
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
  const stage = await openFloor(page);
  await onWhite(stage);
  const before = await stage.screenshot();
  const context = await stage.locator('canvas').evaluateHandle((c: HTMLCanvasElement) => c.getContext('webgl2')!.getExtension('WEBGL_lose_context')!);
  for (let i = 1; i <= 3; i++) {
    await context.evaluate((c) => c.loseContext());
    await expect(stage).toHaveAttribute('data-state', 'lost');
    await context.evaluate((c) => c.restoreContext());
    await settled(page);
    expect(await builds(stage)).toBe(1 + i);
    expect((await stage.screenshot()).equals(before)).toBe(true);
  }
});

// The same in earnest, for a floor that is there and for one that is just being opened. Chrome gives a
// page no graphics any more after the second crash, so this one is in a browser of its own.
test('gets over a crash of the browser’s graphics process', async ({ playwright }) => {
  const browser = await playwright.chromium.launch();
  try {
    const context = await browser.newContext();
    await awayFromHome(context);
    const [page, other] = [await context.newPage(), await context.newPage()];
    const errors = [page, other].map(uncaughtIn);
    const stage = await openFloor(page);
    await onWhite(stage);
    const before = await stage.screenshot();
    await other.goto(`/#${ELSEWHERE}`);
    await expect(other.locator('#fd-color')).toBeVisible();
    // It crashes in the very moment in which the other floor asks for graphics, however fast the
    // machine is: that page waits for an answer to its request.
    const system = await browser.newBrowserCDPSession();
    await other.route('**/crash', async (route) => {
      await system.send('Browser.crashGpuProcess');
      await route.fulfill({ body: '' });
    });
    const answers = await other.evaluateHandle(() => {
      const heard: boolean[] = [];
      const ask = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, ...args: unknown[]) => RenderingContext | null;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
        if (args[0] !== 'webgl2') return ask.apply(this, args);
        if (!heard.length) {
          const crash = new XMLHttpRequest();
          crash.open('GET', '/crash', false);
          crash.send();
        }
        const context = ask.apply(this, args);
        heard.push(context !== null);
        return context;
      } as typeof HTMLCanvasElement.prototype.getContext;
      return heard;
    });
    await other.evaluate((floor) => void (location.hash = floor), FLOOR);
    for (const p of [other, page]) await settled(p);
    expect((await answers.jsonValue())[0]).toBe(false);
    await expect.poll(() => builds(stage)).toBe(2);
    await settled(page);
    expect((await stage.screenshot()).equals(before)).toBe(true);
    expect(errors.flat(), 'uncaught exceptions in the pages').toEqual([]);
  } finally {
    await browser.close();
  }
});

// Without a graphics card, Chrome loses about one in 60,000 of the copies that smooth a drawing: while
// the canvas is at it, something else in the browser makes the copy read from where it writes to.
test('bakes the room again when the graphics have lost a piece of it', async ({ page }) => {
  await page.addInitScript(() => {
    const GL = WebGL2RenderingContext.prototype;
    const copy = GL.blitFramebuffer;
    window.__copies = 0;
    GL.blitFramebuffer = function (...args) {
      if (++window.__copies === window.__lost) this.bindFramebuffer(this.READ_FRAMEBUFFER, this.getParameter(this.DRAW_FRAMEBUFFER_BINDING));
      copy.apply(this, args);
    };
  });
  const stage = await openFloor(page);
  await onWhite(stage);
  const day = await stage.screenshot();
  /** Has the room built in this light, without one of the copies. Gives how many there were. */
  const build = async (light: 'Day' | 'Night', lost = 0) => {
    await page.evaluate((nth) => {
      window.__copies = 0;
      window.__lost = nth;
    }, lost);
    await choose(page, 'Theme', light);
    return page.evaluate(() => window.__copies);
  };
  const once = await build('Night');
  const night = await stage.screenshot();
  expect(once).toBeGreaterThan(20);
  // The first piece of all, some of the room, and the last of the desks and people.
  for (const lost of [1, 3, 4, once]) {
    const [light, picture] = (await builds(stage)) % 2 ? (['Night', night] as const) : (['Day', day] as const);
    const before = await builds(stage);
    expect(await build(light, lost), `copy ${lost}`).toBe(2 * once);
    // Nobody has seen the one with the fault.
    expect(await builds(stage)).toBe(before + 1);
    expect((await stage.screenshot()).equals(picture), `copy ${lost}`).toBe(true);
  }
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
