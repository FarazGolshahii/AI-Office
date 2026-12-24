// The life of the floor's canvas in a real browser with the real PixiJS (plan P3.1, P3.3, P3.4):
// which renderer runs, under which policy, when it draws, when it builds its room, and that neither
// it nor anybody who walks there leaves anything behind.

import type { Locator } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { frames, goTo } from '../support/app';
import { ANY_GRAPHICS, choose, FLOOR, openFloor, settled, stageOf } from '../support/floor';
import { countGpu, type GpuCounts } from '../support/gpu';
import { expect, test } from '../support/test';

test.use({ launchOptions: ANY_GRAPHICS });

/** Another page of the same app. */
const ELSEWHERE = '/__ds/foundations';

/** What a page keeps, without the counts that only ever grow. */
const kept = ({ contexts, objects, memory, listeners, observers }: GpuCounts) => ({ contexts, objects, memory, listeners, observers });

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

test('draws nothing while nothing moves', async ({ page }) => {
  const counts = await countGpu(page);
  await openFloor(page);
  const before = await counts();
  expect(before.draws).toBeGreaterThan(0);
  await page.waitForTimeout(1000);
  expect(await counts()).toEqual(before);
});

// Plan P3.3: "Static geometry is cached and NOT redrawn every animation frame."
test('draws the room from one texture: a move of the camera sends nothing to the graphics card', async ({ page }) => {
  const counts = await countGpu(page);
  const stage = await openFloor(page);
  const before = await counts();
  await choose(page, 'Zoom', 'In');
  await page.waitForTimeout(400);
  const after = await counts();
  // One draw call for each frame of the 240 ms it takes.
  expect(after.draws - before.draws).toBeGreaterThan(3);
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

  /** What the floor does by itself in a tenth of a second. */
  const meanwhile = async () => {
    const before = await counts();
    await page.waitForTimeout(100);
    const after = await counts();
    return { frames: after.frames - before.frames, draws: after.draws - before.draws };
  };
  const sendTwelve = async () => {
    await choose(page, 'Send out', 'Twelve');
    let steps = 0;
    for (let does = await meanwhile(); does.frames > 0; does = await meanwhile()) {
      // The clock stands still: they are ready to go on, but there is nothing new to draw.
      expect(does.draws).toBe(0);
      await page.clock.setFixedTime((now += 700));
      await frames(page);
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
