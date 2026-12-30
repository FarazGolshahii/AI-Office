// The life of the floor's canvas in a real browser with the real PixiJS (plan P3.1): which renderer
// runs, under which policy, when it draws, and that it leaves nothing behind.

import { readFileSync } from 'node:fs';
import { frames, goTo } from '../support/app';
import { ANY_GRAPHICS, FLOOR, openFloor, stageOf } from '../support/floor';
import { countGpu } from '../support/gpu';
import { expect, test } from '../support/test';

test.use({ launchOptions: ANY_GRAPHICS });

/** Another page of the same app. */
const ELSEWHERE = '/__ds/foundations';

/** In the page: opens the floor, leaves it the moment its renderer gets to `state`, and gives the state it was left in. */
async function visit([floor, state, elsewhere]: string[]): Promise<string | undefined> {
  const go = (route: string) => {
    location.hash = route;
    // The browser reports the change a little later. PixiJS could be ready by then.
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  };
  go(floor);
  const stage = await new Promise<HTMLElement>((found) => {
    const look = () => {
      const el = document.querySelector<HTMLElement>(`[data-state="${state}"]`);
      if (!el) return;
      observer.disconnect();
      found(el);
    };
    const observer = new MutationObserver(look);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state'] });
  });
  go(elsewhere);
  while (stage.isConnected) await new Promise((r) => setTimeout(r));
  return stage.dataset.state;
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

test('draws nothing while nothing moves', async ({ page }) => {
  const counts = await countGpu(page);
  await openFloor(page);
  const before = await counts();
  expect(before.draws).toBeGreaterThan(0);
  await page.waitForTimeout(1000);
  const idle = await counts();
  expect([idle.draws - before.draws, idle.frames - before.frames]).toEqual([0, 0]);

  const keepDrawing = page.getByRole('button', { name: 'Keep drawing' });
  await keepDrawing.click();
  await expect.poll(async () => (await counts()).draws - idle.draws).toBeGreaterThan(20);
  await keepDrawing.click();
  await frames(page);
  const after = await counts();
  await page.waitForTimeout(500);
  expect(await counts()).toEqual(after);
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
});

test('comes back as it was after the graphics context was lost', async ({ page }) => {
  const counts = await countGpu(page);
  const stage = await openFloor(page);
  // Chrome does not paint the gradient behind the canvas in quite the same colours every time.
  await stage.evaluate((el) => Object.assign((el as HTMLElement).style, { background: 'white' }));
  const keepDrawing = page.getByRole('button', { name: 'Keep drawing' });
  await keepDrawing.click();
  await frames(page);
  const before = await stage.screenshot();
  const beforeCounts = await counts();
  expect(beforeCounts.webgl1Contexts).toBe(0);
  const context = await stage.locator('canvas').evaluateHandle((c: HTMLCanvasElement) => c.getContext('webgl2')!.getExtension('WEBGL_lose_context')!);
  for (let i = 0; i < 5; i++) {
    await context.evaluate((c) => c.loseContext());
    await expect(stage).toHaveAttribute('data-state', 'lost');
    const pausedDraws = (await counts()).draws;
    await page.waitForTimeout(150);
    expect((await counts()).draws).toBe(pausedDraws);
    await context.evaluate((c) => c.restoreContext());
    await expect(stage).toHaveAttribute('data-state', 'ready');
    await expect(stage).toHaveAttribute('data-rebakes', String(i + 1));
    await frames(page);
    expect((await stage.screenshot()).equals(before)).toBe(true);
    const afterRestore = (await counts()).draws;
    await expect.poll(async () => (await counts()).draws).toBeGreaterThan(afterRestore);
    expect((await counts()).objects).toBeLessThanOrEqual(beforeCounts.objects);
  }
  await keepDrawing.click();
});

test('gives everything back when the page is left, thirty times', async ({ page }) => {
  const counts = await countGpu(page);
  await openFloor(page);
  await goTo(page, ELSEWHERE, (p) => p.locator('#fd-color'));
  const empty = await counts();
  expect(empty).toMatchObject({ contexts: 0, objects: 0 });
  for (let i = 0; i < 30; i++) {
    // Every third time the page is left while PixiJS is still starting.
    const until = i % 3 ? 'ready' : 'starting';
    const last = await page.evaluate(visit, [FLOOR, until, ELSEWHERE]);
    expect(last).toBe(until);
    await expect(stageOf(page)).toHaveCount(0);
  }
  await expect.poll(async () => (await counts()).contexts).toBe(0);
  const after = await counts();
  expect({ ...after, draws: 0, frames: 0 }).toEqual({ ...empty, draws: 0, frames: 0 });
  // Nothing goes on in the background either.
  await page.waitForTimeout(300);
  expect(await counts()).toEqual(after);
});
