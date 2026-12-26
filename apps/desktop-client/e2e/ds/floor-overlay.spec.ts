// What lies over the floor in a real browser (`/__ds/floor`, plan P3.6 and P3.2): names, chips and
// questions as the keyboard, a screen reader, the mouse and fingers find them, at every zoom.

import type { Locator, Page } from '@playwright/test';
import { Camera, ZOOM_MAX } from '../../src/office-canvas/camera';
import { floorBounds, project, type Pt } from '../../src/office-canvas/projection';
import { frames } from '../support/app';
import { checkA11y } from '../support/axe';
import { choose, openFloor, settled, SOFTWARE_GRAPHICS, StillOffice } from '../support/floor';
import { expect, test } from '../support/test';

test.use({ launchOptions: SOFTWARE_GRAPHICS });

let office: StillOffice;
test.beforeEach(async ({ page }) => {
  office = await StillOffice.of(page);
});

const layerOf = (stage: Locator) => stage.locator('.floor-overlay');
const named = (stage: Locator, name: string | RegExp) => stage.getByRole('button', { name });
/** Kai himself, and not what he asks. */
const KAI = /^Kai.*, Frontend, /;
/** What the floor last asked its host for. */
const asked = (page: Page) => page.locator('.floor-lab__asked');
/** Where the camera is, as the layer's style says. */
const view = (stage: Locator) => layerOf(stage).evaluate((el) => el.style.transform);
const zoomOf = async (stage: Locator) => Number(/scale\((.+)\)/.exec(await view(stage))?.[1]);

/** The size of the lab's stage. */
const STAGE = [934, 624] as const;

/** Where a point of the base office is on the page while all of it fits the stage. */
async function onPage(stage: Locator, x: number, y: number, z = 0): Promise<Pt> {
  const camera = new Camera();
  camera.fitToViewport(floorBounds(18, 13), ...STAGE);
  const box = (await stage.boundingBox())!;
  const [left, top] = camera.worldToScreen(...project(x, y, z));
  return [box.x + left, box.y + top];
}

/** How many desks an office needs so that names are this small in the lab's stage. */
const LEVELS = [
  ['tag', '8'],
  ['token', '16'],
  ['dot', '32'],
] as const;

// ---------------------------------------------------------------- What it looks like

for (const theme of ['day', 'night'] as const) {
  // Issue #8: "All 3 zoom LOD tiers (`tag`, `token`, `dot`) switch cleanly at `0.75` and `0.50`."
  for (const [level, people] of LEVELS) {
    test(`names, chips and a question over the floor: ${level}, ${theme}`, async ({ page }) => {
      const stage = await openFloor(page, theme, 'Shown');
      await choose(page, 'People', people);
      await office.show('live', 'kai');
      await expect(layerOf(stage)).toHaveAttribute('data-level', level);
      await expect(stage).toHaveScreenshot(`names-${level}-${theme}.png`);
    });
  }
}

test('names stay over their heads when the floor is larger than its stage, and Mia’s goes with her', async ({ page }) => {
  const stage = await openFloor(page, 'day', 'Shown');
  await office.show('live', '', 800);
  for (let i = 0; i < 2; i++) await choose(page, 'Zoom', 'In');
  await expect.poll(() => zoomOf(stage)).toBe(1.25);
  await expect(named(stage, 'Mia → Ravi')).toBeVisible();
  // Hers alone is moved without being painted again.
  const moved = await layerOf(stage).evaluate((el) => [...el.querySelectorAll('*')].filter((x) => getComputedStyle(x).willChange !== 'auto').map((x) => x.querySelector('.floor-name__text')?.textContent));
  expect(moved).toEqual(['Mia → Ravi']);
  await expect(stage).toHaveScreenshot('names-close-day.png');
});

// ---------------------------------------------------------------- What it is called

// Issue #8 on the board: "Keyboard navigation, screen-reader labels, hotspot links, consult arcs".
test('a screen reader hears who is there, in which state, at what, and where the chips lead', async ({ page }) => {
  const stage = await openFloor(page, 'day', 'Shown');
  await office.show('live', 'kai');
  await expect(stage).toMatchAriaSnapshot(`
    - region "Office floor":
      - img "Office floor with 9 people at 10 desks"
      - button "Nora , Analyst, Idle. Free. Show in the inspector"
      - button "Omar Working on TSK-8 , Architect, Working. TSK-8 · Task 8. Show in the inspector"
      - button "Lena , UI/UX, Idle. Free. Show in the inspector"
      - button "Theo Benched , Docs, Paused. Benched by you. Show in the inspector"
      - button "Kai Working on TSK-7 , Frontend, Working. TSK-7 · Task 7. Show in the inspector" [pressed]
      - 'button "Kai asked Omar: is task.status an enum?"'
      - button "Ravi TSK-11 needs you , Backend, Needs you. TSK-11 · blocked. Show in the inspector"
      - button "Mia → Ravi , QA Tester, Working. Bug report · TSK-11 → Ravi. Show in the inspector"
      - button "Sara Waiting on TSK-11 , Security, Waiting. Waiting on TSK-11. Show in the inspector"
      - button "Hire someone for open desk E1"
      - button "Hire someone for open desk E2"
      - button "Sam Watching the board , Scrum Master, Working. Watching 11 tasks. Show in the inspector"
      - button "Your desk"
      - button "Sprint board"
      - button "Library"
      - button "Sandbox · 1 of 2 busy"
  `);
});

for (const [state, prepare] of [
  ['default', async () => {}],
  ['selected', (page: Page) => choose(page, 'Selected', 'Kai')],
  ['night', (page: Page) => choose(page, 'Theme', 'Night')],
  ['reduced motion', (page: Page) => page.emulateMedia({ reducedMotion: 'reduce' })],
] as const) {
  // Issue #8: "`axe` reports **0 violations** across default, selected, night, and reduced-motion
  // states."
  test(`axe has nothing to say about it: ${state}`, async ({ page }) => {
    const stage = await openFloor(page, 'day', 'Shown');
    await choose(page, 'Scene', 'Live');
    await prepare(page);
    for (const [level, people] of LEVELS) {
      await choose(page, 'People', people);
      await expect(layerOf(stage)).toHaveAttribute('data-level', level);
      await checkA11y(page, { name: `${state}-${level}`, strict: true });
    }
  });
}

// ---------------------------------------------------------------- The keyboard

/** What has the focus, among the floor's buttons, and how it looks. */
const focused = (stage: Locator) =>
  stage.evaluate((el) => {
    const probe = el.appendChild(document.createElement('i'));
    probe.style.boxShadow = 'var(--focus-ring)';
    const ring = getComputedStyle(probe).boxShadow;
    probe.remove();
    const button = document.activeElement as HTMLElement;
    const [at, stage] = [button.getBoundingClientRect(), el.getBoundingClientRect()];
    return {
      index: [...el.querySelectorAll('button')].indexOf(button as HTMLButtonElement),
      // Around what one sees of it: the bubble of a question is smaller than its button.
      ringed: [button, ...button.children].some((part) => getComputedStyle(part).boxShadow === ring),
      /** How far it is from the nearest edge of the stage. */
      room: Math.min(at.left - stage.left, at.top - stage.top, stage.right - at.right, stage.bottom - at.bottom),
    };
  });

// Issue #8: "Full keyboard navigation in desk reading order + visible focus rings."
for (const [level, people] of LEVELS) {
  test(`the Tab key goes from desk to desk as one reads them, and the view stays as it is: ${level}`, async ({ page }) => {
    const stage = await openFloor(page, 'day', 'Shown');
    await choose(page, 'People', people);
    await choose(page, 'Scene', 'Live');
    const buttons = await named(stage, /./).count();
    // The desks, with the two of the next wing and what Kai asks, then Sam and four places.
    expect(buttons).toBe(Number(people) + 2 + 1 + 5);
    const before = await view(stage);
    await page.getByRole('group', { name: 'Zoom' }).getByRole('button', { name: 'In' }).focus();
    for (let index = 0; index < buttons; index++) {
      await page.keyboard.press('Tab');
      expect(await focused(stage)).toMatchObject({ index, ringed: true });
    }
    expect(await view(stage)).toBe(before);
    await page.keyboard.press('Tab');
    expect((await focused(stage)).index).toBe(-1);
    await page.keyboard.press('Shift+Tab');
    expect((await focused(stage)).index).toBe(buttons - 1);
  });
}

test('Enter and Space do what a click does', async ({ page }) => {
  const stage = await openFloor(page, 'day', 'Shown');
  await named(stage, /^Kai/).press('Enter');
  await expect(named(stage, /^Kai/)).toHaveAttribute('aria-pressed', 'true');
  await named(stage, /^Omar/).press('Space');
  await expect(named(stage, /^Omar/)).toHaveAttribute('aria-pressed', 'true');
  await expect(named(stage, /^Kai/)).toHaveAttribute('aria-pressed', 'false');
  for (const [name, wish] of [
    ['Hire someone for open desk A4', 'Hire for A4'],
    ['Your desk', 'Open /desk'],
    ['Sprint board', 'Open /board'],
    ['Library', 'Open /library'],
    ['Sandbox · idle', 'Open /settings#sandbox'],
  ]) {
    await named(stage, name).press('Enter');
    await expect(asked(page)).toHaveText(wish);
  }
  // A question shows whoever asks it.
  await choose(page, 'Scene', 'Live');
  await expect(named(stage, KAI)).toHaveAttribute('aria-pressed', 'false');
  await named(stage, /^Kai asked Omar/).press('Enter');
  await expect(named(stage, KAI)).toHaveAttribute('aria-pressed', 'true');
});

test('whatever the Tab key reaches comes into view on a floor larger than its stage', async ({ page }) => {
  // Each move lands at once.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const stage = await openFloor(page, 'day', 'Shown');
  await choose(page, 'Scene', 'Live');
  await stage.hover();
  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, -400);
  await expect.poll(() => zoomOf(stage)).toBe(ZOOM_MAX);
  await page.getByRole('group', { name: 'Zoom' }).getByRole('button', { name: 'In' }).focus();
  const views = new Set<string>();
  for (let index = 0; index < 16; index++) {
    await page.keyboard.press('Tab');
    await frames(page);
    const now = await focused(stage);
    expect(now.index).toBe(index);
    // Its ring takes 4 px.
    expect(now.room).toBeGreaterThan(4);
    views.add(await view(stage));
  }
  expect(views.size).toBeGreaterThan(3);
});

// ---------------------------------------------------------------- Room for all of it

for (const people of [8, 16, 24, 32]) {
  // Plan §3.8: text of 11 px and targets of 24 px at every zoom (WCAG 2.5.8).
  test(`everything is large enough to read and to hit, and nothing hides anything, with ${people} desks`, async ({ page }) => {
    const stage = await openFloor(page, 'day', 'Shown');
    await choose(page, 'People', String(people));
    await office.show('live', '');
    const things = await stage.evaluate((el) =>
      [...el.querySelectorAll<HTMLElement>('.floor-overlay button')].map((thing) => {
        const { left, top, width, height } = thing.getBoundingClientRect();
        const text = thing.querySelector<HTMLElement>(':is(.floor-name__token, .floor-name__text)') ?? thing;
        return {
          name: thing.textContent ?? '',
          box: [left, top, left + width, top + height],
          font: parseFloat(getComputedStyle(text).fontSize) * (height / thing.offsetHeight),
        };
      }),
    );
    expect(things).toHaveLength(people + 2 + 1 + 5);
    const small = things.filter(({ box, font }) => font < 10.99 || Math.min(box[2] - box[0], box[3] - box[1]) < 23.99);
    expect(small).toEqual([]);
    const hidden = things.flatMap((a, i) =>
      things.slice(i + 1).flatMap((b) => {
        const [w, h] = [0, 1].map((side) => Math.min(a.box[side + 2], b.box[side + 2]) - Math.max(a.box[side], b.box[side]));
        return w > 0.5 && h > 0.5 ? [`${a.name} / ${b.name}: ${w.toFixed(1)} × ${h.toFixed(1)}`] : [];
      }),
    );
    expect(hidden).toEqual([]);
  });
}

test('a token says its name while the pointer or the focus is on it, until Esc', async ({ page }) => {
  const stage = await openFloor(page, 'day', 'Shown');
  await choose(page, 'People', '16');
  const kai = named(stage, /^Kai/);
  const shown = () => kai.locator('.floor-name__text').evaluate((el) => el.getBoundingClientRect().width > 10);
  expect(await shown()).toBe(false);
  await kai.hover();
  expect(await shown()).toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(shown).toBe(false);
  await page.mouse.move(0, 0);
  await page.getByRole('group', { name: 'Zoom' }).getByRole('button', { name: 'In' }).focus();
  // A, B, then the wings: Kai is the fifth.
  for (let i = 0; i < 5; i++) await page.keyboard.press('Tab');
  await expect(kai).toBeFocused();
  expect(await shown()).toBe(true);
});

// ---------------------------------------------------------------- One layer

// Issue #8: "Camera pan/zoom updates only a single CSS transform on the overlay container."
test('a move of the camera is one write to the page in each frame, however many people there are', async ({ page }) => {
  const stage = await openFloor(page, 'day', 'Shown');
  await choose(page, 'People', '32');
  const written = await layerOf(stage).evaluate(async (layer) => {
    const zoomIn = [...document.querySelectorAll('[aria-label="Zoom"] button')].pop() as HTMLButtonElement;
    const frames: string[][] = [[]];
    const observer = new MutationObserver((records) => {
      const writes = records.map((r) => `${r.attributeName ?? r.type} of ${r.target === layer ? 'the layer' : (r.target as Element).className}`);
      frames[frames.length - 1].push(...writes);
    });
    observer.observe(layer, { subtree: true, attributes: true, childList: true, characterData: true });
    zoomIn.click();
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      frames.push([]);
    }
    observer.disconnect();
    return frames;
  });
  const moves = written.filter((writes) => writes.length > 0);
  // It is no jump. How many frames it has in its 240 ms depends on the machine.
  expect(moves.length).toBeGreaterThan(1);
  // On the way dots turn into tokens and those into names, and the chips on the wall part no more:
  // three attributes of the layer.
  const others = moves.map((writes) => writes.join()).filter((writes) => writes !== 'style of the layer');
  expect(others.filter((writes) => !/^style of the layer,data-(level|tight) of the layer$/.test(writes))).toEqual([]);
  expect(others.length).toBeLessThanOrEqual(3);
});

// ---------------------------------------------------------------- Mouse and fingers

test('a click finds people, their screens and open desks on the canvas itself', async ({ page }) => {
  const stage = await openFloor(page, 'day', 'Shown');
  // Kai's back, Omar's screen and the desk nobody has.
  for (const [x, y, z, name] of [
    [4, 10.07, 45, /^Kai/],
    [7, 5.235, 55, /^Omar/],
  ] as const) {
    await page.mouse.click(...(await onPage(stage, x, y, z)));
    await expect(named(stage, name)).toHaveAttribute('aria-pressed', 'true');
  }
  const desk = await onPage(stage, 13.6, 5.2, 34);
  await page.mouse.move(...desk);
  await expect(stage.locator('.office-canvas')).toHaveCSS('cursor', 'pointer');
  await page.mouse.click(...desk);
  await expect(asked(page)).toHaveText('Hire for A4');
  // Bare floor: nothing happens as long as all of it is in view.
  const before = await view(stage);
  await page.mouse.click(...(await onPage(stage, 9.9, 7.4)));
  await frames(page);
  expect(await view(stage)).toBe(before);
  await expect(named(stage, /^Omar/)).toHaveAttribute('aria-pressed', 'true');
});

test('the wheel zooms about the cursor and a drag moves the floor, which selects nobody', async ({ page }) => {
  const stage = await openFloor(page, 'day', 'Shown');
  const kai = named(stage, /^Kai/);
  const middle = async () => {
    const box = (await kai.boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height] as const;
  };
  const head = await middle();
  await page.mouse.move(...head);
  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, -120);
  await expect.poll(() => zoomOf(stage)).toBe(ZOOM_MAX);
  // The name's foot is under the cursor, and stays there.
  const close = await middle();
  expect(Math.hypot(close[0] - head[0], close[1] - head[1])).toBeLessThan(1);
  // From the name itself: it moves with the floor and is not pressed.
  await page.mouse.move(close[0], close[1] - 10);
  await page.mouse.down();
  await page.mouse.move(close[0] + 60, close[1] - 40, { steps: 5 });
  await expect(stage.locator('.office-canvas')).toHaveCSS('cursor', 'grabbing');
  await frames(page);
  const moved = await middle();
  expect([moved[0] - close[0], moved[1] - close[1]].map(Math.round)).toEqual([60, -30]);
  await page.mouse.up();
  await expect(kai).toHaveAttribute('aria-pressed', 'false');
  // The next click is one again.
  await kai.click();
  await expect(kai).toHaveAttribute('aria-pressed', 'true');
});

test('two fingers zoom the floor and a tap selects, without moving the page', async ({ page }) => {
  const stage = await openFloor(page, 'day', 'Shown');
  const client = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: readonly Pt[]) =>
    client.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const [x, y] = await onPage(stage, 9.9, 7.4);
  const held = (await named(stage, /^Kai/).boundingBox())!;
  const scrolled = await page.evaluate(() => scrollY);
  await touch('touchStart', [[x - 100, y]]);
  await touch('touchStart', [[x - 100, y], [x + 100, y]]);
  for (let i = 1; i <= 4; i++) await touch('touchMove', [[x - 100 - 5 * i, y], [x + 100 + 5 * i, y]]);
  await touch('touchEnd', []);
  await expect.poll(() => zoomOf(stage)).toBeCloseTo(1.2, 2);
  expect(await page.evaluate(() => [scrollY, visualViewport!.scale])).toEqual([scrolled, 1]);
  // Kai was left of and below the point between the fingers: a fifth farther now.
  const foot = (box: typeof held) => [box.x + box.width / 2, box.y + box.height];
  const [before, after] = [foot(held), foot((await named(stage, /^Kai/).boundingBox())!)];
  expect(Math.abs(after[0] - x - 1.2 * (before[0] - x))).toBeLessThan(1);
  expect(Math.abs(after[1] - y - 1.2 * (before[1] - y))).toBeLessThan(1);
  await touch('touchStart', [[after[0], after[1] + 30]]);
  await touch('touchEnd', []);
  await expect(named(stage, /^Kai/)).toHaveAttribute('aria-pressed', 'true');
});

test('names, chips and pointer work while there is no canvas, and with it again', async ({ page }) => {
  const stage = await openFloor(page, 'day', 'Shown');
  const context = await stage.locator('canvas').evaluateHandle((c: HTMLCanvasElement) => c.getContext('webgl2')!.getExtension('WEBGL_lose_context')!);
  await context.evaluate((c) => c.loseContext());
  await expect(stage).toHaveAttribute('data-state', 'lost');
  await page.getByRole('group', { name: 'Zoom' }).getByRole('button', { name: 'In' }).click();
  // Without frames a move lands at once.
  expect(await zoomOf(stage)).toBe(1.12);
  await named(stage, /^Kai/).click();
  await expect(named(stage, /^Kai/)).toHaveAttribute('aria-pressed', 'true');
  await context.evaluate((c) => c.restoreContext());
  await settled(page);
  await choose(page, 'Zoom', 'Out');
  await expect.poll(() => zoomOf(stage)).toBe(1);
});
