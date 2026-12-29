// The office grows in a real browser (`/__ds/floor`, plan P3.8): a new colleague at an open desk, a
// wing that opens for the ninth one, and the view of it.

import type { Locator, Page } from '@playwright/test';
import { Camera } from '../../src/office-canvas/camera';
import { EASE_STANDARD } from '../../src/office-canvas/easing';
import { REFIT_MS } from '../../src/office-canvas/growth';
import { floorBounds, project } from '../../src/office-canvas/projection';
import { choose, onWhite, openFloor, settled, SOFTWARE_GRAPHICS, StillOffice } from '../support/floor';
import { expect, test } from '../support/test';

test.use({ launchOptions: SOFTWARE_GRAPHICS });

/** The size of the lab's stage. */
const STAGE = [934, 624] as const;

/**
 * What the page shows at the end of a frame: the room by its number, names, chips to hire somebody,
 * and the view as zoom, x and y.
 */
interface Moment {
  /** The time of the frame, in ms. */
  at: number;
  builds: number;
  names: number;
  hire: number;
  view: number[];
  /** Whether the view is still on its way. */
  moving: boolean;
  /** Whatever the style sheet moves just now, and for how many ms. */
  styled: string[];
}

/**
 * Presses "Hire" and writes down every frame that changes something, until there is a new room and
 * the view of it is at rest.
 */
function watchHire(stage: Locator): Promise<Moment[]> {
  return stage.evaluate(async (el) => {
    const layer = el.querySelector<HTMLElement>('.floor-overlay')!;
    const look = (): Moment => {
      const { a, e, f } = new DOMMatrix(layer.style.transform);
      return {
        at: document.timeline.currentTime as number,
        builds: Number(el.dataset.builds),
        names: layer.querySelectorAll('.floor-name').length,
        hire: layer.querySelectorAll('.floor-chip--hire').length,
        view: [a, e, f],
        moving: el.dataset.moving === 'true',
        styled: el.getAnimations({ subtree: true }).map((a) => `${(a as CSSAnimation).animationName} ${a.effect?.getTiming().duration}`),
      };
    };
    const moments = [look()];
    const last = () => moments[moments.length - 1];
    const rest = new Promise<void>((done) => {
      const observer = new MutationObserver(() => {
        moments.push(look());
        if (last().builds === moments[0].builds || last().moving) return;
        observer.disconnect();
        done();
      });
      observer.observe(el, { subtree: true, childList: true, attributeFilter: ['style', 'data-builds', 'data-moving'] });
    });
    document.querySelector<HTMLButtonElement>('[aria-label="Team"] button')!.click();
    await rest;
    return moments;
  });
}

/** The camera when a floor so many tiles wide fits the stage. */
function fitted(tiles: number): Camera {
  const camera = new Camera();
  camera.fitToViewport(floorBounds(18, 13), ...STAGE);
  camera.setFloor(floorBounds(tiles, 13));
  return camera;
}

/** A view as good as this one: zoom, x and y. */
const near = ([zoom, x, y]: readonly number[]) => [expect.closeTo(zoom, 3), expect.closeTo(x, 1), expect.closeTo(y, 1)];
const fit = (tiles: number) => near([fitted(tiles).zoom, fitted(tiles).x, fitted(tiles).y]);

/** Where everybody's name is on the floor. */
const places = (stage: Locator) =>
  stage.locator('.floor-name').evaluateAll((names) => Object.fromEntries(names.map((el) => [el.querySelector('.floor-name__text')!.firstChild!.textContent, (el as HTMLElement).style.translate])));

/** What the floor last asked its host for. */
const asked = (page: Page) => page.locator('.floor-lab__asked');

// Acceptance of #9: "Hiring into an existing open desk animates desk + avatar entry cleanly."
for (const theme of ['day', 'night'] as const) {
  test(`somebody new comes in at an open desk, ${theme}`, async ({ page }) => {
    const office = await StillOffice.of(page);
    const stage = await openFloor(page, theme);
    await choose(page, 'Team', 'Hire');
    await office.wait(45);
    await settled(page);
    await expect(stage).toHaveScreenshot(`hired-${theme}.png`);
  });
}

test('whoever came in is there as if it had always been so, and whose hire is undone is gone without a trace', async ({ page }) => {
  const office = await StillOffice.of(page);
  const stage = await openFloor(page);
  await onWhite(stage);
  const empty = await stage.screenshot();
  await choose(page, 'Team', 'Hire');
  // The clock stands still: there is nothing of the desk but its outline yet.
  expect((await stage.screenshot()).equals(empty)).toBe(true);
  await office.rest();
  const there = await stage.screenshot();
  await choose(page, 'Team', 'Undo');
  expect((await stage.screenshot()).equals(empty)).toBe(true);
  // With reduced motion the desk is at once as it was when all was over.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await choose(page, 'Team', 'Hire');
  expect([there.equals(empty), (await stage.screenshot()).equals(there)]).toEqual([false, true]);
  await expect(stage).toHaveAttribute('data-builds', '1');
});

// "Rebuild cached static scene layer once when wing count increases.", "Smoothly refit/lerp camera so
// the new wing is framed nicely without jarring jumps".
test('the ninth person opens a wing: the room, its desks, names and chips in one frame, and the view goes to fit it', async ({ page }) => {
  const stage = await openFloor(page, 'day', 'Shown');
  await choose(page, 'Scene', 'Done');
  const [before, ...after] = await watchHire(stage);
  const waiting = after.filter((m) => m.builds === 1);
  const [first, ...way] = after.slice(waiting.length);
  const last = way[way.length - 1];
  expect(before).toMatchObject({ builds: 1, names: 9, hire: 2, view: fit(18), moving: false, styled: [] });
  expect(waiting.map((m) => ({ ...m, at: before.at }))).toEqual(waiting.map(() => before));
  expect(first).toMatchObject({ builds: 2, names: 10, hire: 9, view: before.view, moving: true, styled: ['floor-name-in 220'] });
  // Each frame on the way shows the view where `--ease-standard` has it by then.
  for (const m of way) {
    const ms = m.at - first.at;
    const share = EASE_STANDARD(ms / REFIT_MS);
    expect(m, `after ${ms} ms`).toMatchObject({ builds: 2, names: 10, hire: 9, view: near(before.view.map((v, i) => v + (last.view[i] - v) * share)), moving: ms < REFIT_MS });
  }
  expect(last).toMatchObject({ view: fit(30), moving: false, styled: [] });
  // The next one sits down in the wing that is there.
  await choose(page, 'Team', 'Hire');
  await expect(stage).toHaveAttribute('data-builds', '2');
});

// "respecting user zoom if unchanged"
test('a view that somebody has moved stays where it is when a wing opens', async ({ page }) => {
  const stage = await openFloor(page, 'day', 'Shown');
  await choose(page, 'Scene', 'Done');
  await choose(page, 'Zoom', 'In');
  const [before, ...after] = await watchHire(stage);
  expect(before.view[0]).toBeCloseTo(1.12, 3);
  expect(after[after.length - 1]).toMatchObject({ builds: 2, names: 10, hire: 9 });
  expect(after.filter((m) => m.moving || m.view.join() !== before.view.join())).toEqual([]);
});

// "Reduced motion skips scale/pan animations and settles immediately."
test('with reduced motion a wing, its desks and the view of it are there at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const stage = await openFloor(page, 'day', 'Shown');
  await onWhite(stage);
  await choose(page, 'Scene', 'Done');
  const after = (await watchHire(stage)).filter((m) => m.builds > 1);
  expect(after).toHaveLength(1);
  expect(after[0]).toMatchObject({ names: 10, hire: 9, view: fit(30), moving: false, styled: [] });
  const picture = await stage.screenshot();
  await page.waitForTimeout(400);
  expect((await stage.screenshot()).equals(picture)).toBe(true);
});

// "Keep ghost open desks (`E1`, `E2`, ...) visible and clickable for future hires."
test('the open desks of a new wing are there to be filled', async ({ page }) => {
  const stage = await openFloor(page, 'day', 'Shown');
  await choose(page, 'Scene', 'Done');
  await choose(page, 'Team', 'Hire');
  for (const desk of ['E2', 'E3', 'E4', 'E5', 'E6', 'E7', 'E8', 'E9', 'E10']) {
    await stage.getByRole('button', { name: `Hire someone for open desk ${desk}`, exact: true }).click();
    await expect(asked(page)).toHaveText(`Hire for ${desk}`);
  }
  // The outline of E3 on the canvas itself, left of its chip.
  const box = (await stage.boundingBox())!;
  const [x, y] = fitted(30).worldToScreen(...project(18.4, 5.5));
  await page.mouse.click(box.x + x, box.y + y);
  await expect(asked(page)).toHaveText('Hire for E3');
});

// Board: "Hiring agents past 8 and 16 seats expands wings cleanly, updates A* walkable grid, and
// refits camera smoothly."
for (const [people, newcomer, rooms] of [
  [8, 'Ana', 1],
  [16, 'Ines', 2],
  [24, 'Quinn', 2],
] as const) {
  test(`whoever is on their way walks on while ${people} people become ${people + 1}`, async ({ page }) => {
    const office = await StillOffice.of(page);
    const stage = await openFloor(page, 'day', 'Shown');
    await choose(page, 'People', String(people));
    await choose(page, 'Scene', 'Done');
    const home = await places(stage);
    await choose(page, 'Send out', 'Twelve');
    // One trip is planned in each frame, so they do not all set out at the same moment.
    for (let i = 0; i < 8; i++) {
      await office.wait(250);
      await settled(page);
    }
    const underway = await places(stage);
    expect(Object.keys(home).filter((name) => underway[name] !== home[name]).length).toBeGreaterThan(5);
    await expect(stage).toHaveAttribute('data-builds', String(rooms));
    await choose(page, 'Team', 'Hire');
    await expect(stage).toHaveAttribute('data-builds', String(rooms + 1));
    // The clock stands still, and so does everybody. Only the room around them is another one.
    const { [newcomer]: place, ...others } = await places(stage);
    expect(others).toEqual(underway);
    // In the end they are all at home again.
    await office.rest();
    await office.rest();
    expect(await places(stage)).toEqual({ ...home, [newcomer]: place });
  });
}
