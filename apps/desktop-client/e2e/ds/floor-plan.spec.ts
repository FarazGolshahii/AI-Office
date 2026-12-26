// The plan of the office in a real browser (`/__ds/floor`, plan P3.11, issue #12): what it looks
// like, that the keyboard and a screen reader find in it what the room has, and that nothing is lost
// when one takes the place of the other.

import type { Locator, Page } from '@playwright/test';
import { Camera } from '../../src/office-canvas/camera';
import { PLAN, planBounds } from '../../src/office-canvas/planView';
import type { Pt } from '../../src/office-canvas/projection';
import { frames } from '../support/app';
import { checkA11y } from '../support/axe';
import { choose, openFloor, settled, SOFTWARE_GRAPHICS, StillOffice } from '../support/floor';
import { countGpu } from '../support/gpu';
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
/** What moves with somebody. */
const personOf = (page: Page, name: RegExp) => page.locator('.floor-person', { has: page.getByRole('button', { name }) });

/** Opens the floor and shows the plan of it. */
async function openPlan(page: Page, theme: 'day' | 'night' = 'day'): Promise<Locator> {
  const stage = await openFloor(page, theme, 'Shown');
  await choose(page, 'View', 'Plan');
  await expect(layerOf(stage)).toHaveAttribute('data-view', 'plan');
  return stage;
}

/** Where a tile of the base office is on the page while all of the plan fits the lab's stage. */
async function onPage(stage: Locator, x: number, y: number): Promise<Pt> {
  const camera = new Camera();
  camera.setFloor(planBounds(18, 13), 0, PLAN);
  camera.resize(934, 624);
  const box = (await stage.boundingBox())!;
  const [left, top] = camera.worldToScreen(...PLAN.project(x, y));
  return [box.x + left, box.y + top];
}

/** The middle of something on the page. */
async function middleOf(what: Locator): Promise<Pt> {
  const { x, y, width, height } = (await what.boundingBox())!;
  return [x + width / 2, y + height / 2];
}

/** Lets time go by until nobody is on their way any more. */
async function untilHome(page: Page): Promise<void> {
  await expect
    .poll(async () => {
      await office.wait(400);
      await frames(page);
      return page.locator('[data-walking]').count();
    })
    .toBe(0);
  await settled(page);
}

/** How many desks an office needs so that names are this small in the lab's stage. */
const LEVELS = [
  ['tag', '8'],
  ['token', '16'],
  ['dot', '32'],
] as const;

// ---------------------------------------------------------------- What it looks like

for (const theme of ['day', 'night'] as const) {
  for (const [level, people] of LEVELS) {
    test(`the plan of the office: ${level}, ${theme}`, async ({ page }) => {
      const stage = await openPlan(page, theme);
      await choose(page, 'People', people);
      await office.show('live', 'kai');
      await expect(layerOf(stage)).toHaveAttribute('data-level', level);
      await expect(stage).toHaveScreenshot(`plan-${level}-${theme}.png`);
    });
  }

  test(`somebody on their way through it, with what they carry, ${theme}`, async ({ page }) => {
    const stage = await openPlan(page, theme);
    await office.show('live', 'mia', 800);
    await expect(named(stage, /^Mia Bug report TSK-11 → Ravi/)).toHaveAttribute('aria-pressed', 'true');
    await expect(stage).toHaveScreenshot(`plan-walk-${theme}.png`);
  });
}

test('everything on the page is where the canvas has it, at every zoom', async ({ page }) => {
  const stage = await openPlan(page);
  await choose(page, 'Scene', 'Live');
  // Kai's seat, and the open desk next to the glass office.
  const [kai, desk] = [named(stage, KAI), named(stage, /^Open desk E1/)];
  const near = ([x, y]: Pt, [there, then]: Pt) => Math.hypot(x - there, y - then) < 0.6;
  expect(near(await middleOf(kai), await onPage(stage, 4, 10.15))).toBe(true);
  expect(near(await middleOf(desk), await onPage(stage, 16.2, 5.5))).toBe(true);
  for (const [button, zoom] of [
    ['In', 1.12],
    ['In', 1.25],
    ['Out', 1.12],
    ['Out', 1],
  ] as const) {
    await choose(page, 'Zoom', button);
    const [tile, away] = [64 * (624 / 848) * zoom, await middleOf(desk)];
    const { width, height } = (await desk.boundingBox())!;
    expect([Math.round(width), Math.round(height)]).toEqual([Math.round(2 * tile), Math.round(tile)]);
    const [x, y] = await middleOf(kai);
    expect(near([(away[0] - x) / tile, (away[1] - y) / tile], [16.2 - 4, 5.5 - 10.15])).toBe(true);
  }
});

// ---------------------------------------------------------------- Whoever does not see it

test('a screen reader hears of the wings, of everybody and of the tasks that wait on their desks', async ({ page }) => {
  const stage = await openPlan(page);
  await office.show('live', 'kai', 800);
  await expect(stage).toMatchAriaSnapshot(`
    - region "Office floor":
      - img "Office floor with 9 people at 10 desks"
      - text: Expansion wing
      - button "Nora , Analyst, Idle. Free. Show in the inspector"
      - button "Omar , Architect, Working. TSK-8 · Task 8. Show in the inspector"
      - img "1 task waiting for Omar"
      - button "Lena , UI/UX, Idle. Free. Show in the inspector"
      - button "Theo , Docs, Paused. Benched by you. Show in the inspector"
      - button "Kai , Frontend, Working. TSK-7 · Task 7. Show in the inspector" [pressed]
      - 'button "Kai asked Omar: is task.status an enum?"'
      - img "1 task waiting for Kai"
      - button "Ravi , Backend, Needs you. TSK-11 · blocked. Show in the inspector"
      - button "Ravi is stuck on TSK-11. Open alerts"
      - img "3 tasks waiting for Ravi"
      - button "Mia Bug report TSK-11 → Ravi , QA Tester, Working. Bug report · TSK-11 → Ravi. Show in the inspector"
      - button "Sara , Security, Waiting. Waiting on TSK-11. Show in the inspector"
      - button "Open desk E1, hire someone for it"
      - button "Open desk E2, hire someone for it"
      - button "Sam , Scrum Master, Working. Watching 11 tasks. Show in the inspector"
      - button "You CEO , Your desk"
      - button "Sprint board"
      - button "Library"
      - button "Sandbox · 1 of 2 busy"
  `);
});

for (const [state, theme, prepare] of [
  ['day', 'day', async () => {}],
  ['night', 'night', async () => {}],
  ['reduced motion', 'day', (page: Page) => page.emulateMedia({ reducedMotion: 'reduce' })],
] as const) {
  // Issue #12: "Plan view passes `axe` with 0 violations in Day and Night themes."
  test(`axe has nothing to say about it: ${state}`, async ({ page }) => {
    const stage = await openPlan(page, theme);
    await prepare(page);
    for (const [level, people] of LEVELS) {
      await choose(page, 'People', people);
      // Mia is on her way, with a card.
      await office.show('live', 'kai', 800);
      await expect(layerOf(stage)).toHaveAttribute('data-level', level);
      await checkA11y(page, { name: `${state}-${level}`, strict: true });
    }
  });
}

// ---------------------------------------------------------------- The keyboard

// Issue #12: "Ensure full Day/Night support, keyboard focus order, and reduced-motion support."
for (const [level, people] of LEVELS) {
  test(`the Tab key goes through it as through the room, and shows where it is: ${level}`, async ({ page }) => {
    const stage = await openPlan(page);
    await choose(page, 'People', people);
    await choose(page, 'Scene', 'Live');
    await expect(layerOf(stage)).toHaveAttribute('data-level', level);
    const buttons = await named(stage, /./).count();
    // Everybody, two open desks, a question and five places, and one of eight is stuck.
    expect(buttons).toBe(Number(people) + 2 + 1 + 5 + Number(people) / 8);
    await page.getByRole('group', { name: 'Zoom' }).getByRole('button', { name: 'In' }).focus();
    for (let index = 0; index < buttons; index++) {
      await page.keyboard.press('Tab');
      const now = await stage.evaluate((el) => {
        const probe = el.appendChild(document.createElement('i'));
        probe.style.boxShadow = 'var(--focus-ring)';
        const ring = getComputedStyle(probe).boxShadow;
        probe.remove();
        const button = document.activeElement as HTMLButtonElement;
        // At any size, whoever has the focus says all of their name.
        const name = button.querySelector<HTMLElement>('.floor-token__name');
        const says = !name || (name.offsetWidth > 10 && name.scrollWidth <= name.clientWidth);
        // Around what one sees of it: the bubble of a question is smaller than its button.
        const ringed = [button, ...button.children].some((part) => getComputedStyle(part).boxShadow === ring);
        return { index: [...el.querySelectorAll('button')].indexOf(button), ringed, says };
      });
      expect(now).toEqual({ index, ringed: true, says: true });
    }
  });
}

test('a token says its name while the pointer is on it, until Esc', async ({ page }) => {
  const stage = await openPlan(page);
  for (const people of ['16', '32']) {
    await choose(page, 'People', people);
    const name = named(stage, /^Omar/).locator('.floor-token__name');
    /** How much of it one sees: 0 is nothing, 1 is all. */
    const seen = () => name.evaluate((el: HTMLElement) => (el.offsetWidth > 1 ? el.clientWidth / el.scrollWidth : 0));
    expect(await seen()).toBe(0);
    await named(stage, /^Omar/).hover();
    expect(await seen()).toBe(1);
    // From the token to the name, which does not go away under the pointer (WCAG 1.4.13).
    await name.hover();
    expect(await seen()).toBe(1);
    await page.keyboard.press('Escape');
    await expect.poll(seen).toBe(0);
    await page.mouse.move(0, 0);
  }
});

test('Enter, Space and the mouse do in it what they do in the room', async ({ page }) => {
  const stage = await openPlan(page);
  const asked = page.locator('.floor-lab__asked');
  await named(stage, /^Kai/).press('Enter');
  await expect(named(stage, /^Kai/)).toHaveAttribute('aria-pressed', 'true');
  await named(stage, /^Omar/).press('Space');
  await expect(named(stage, /^Omar/)).toHaveAttribute('aria-pressed', 'true');
  await named(stage, /^Lena/).click();
  await expect(named(stage, /^Lena/)).toHaveAttribute('aria-pressed', 'true');
  // A desk belongs to whoever works there.
  await page.mouse.click(...(await onPage(stage, 4.9, 8.75)));
  await expect(named(stage, /^Kai/)).toHaveAttribute('aria-pressed', 'true');
  for (const [name, wish] of [
    ['Open desk A4, hire someone for it', 'Hire for A4'],
    [/^You CEO/, 'Open /desk'],
    ['Sprint board', 'Open /board'],
    ['Library', 'Open /library'],
    ['Sandbox · idle', 'Open /settings#sandbox'],
  ] as const) {
    await named(stage, name).click();
    await expect(asked).toHaveText(wish);
  }
  // Somebody gets stuck: there is a sign over their desk, which leads to what is wrong.
  await choose(page, 'Scene', 'Live');
  const sign = named(stage, 'Ravi is stuck on TSK-11. Open alerts');
  await sign.press('Enter');
  await expect(asked).toHaveText('Alerts of ravi');
  await named(stage, 'Library').click();
  await sign.click();
  await expect(asked).toHaveText('Alerts of ravi');
});

// ---------------------------------------------------------------- Room for all of it

for (const people of [8, 16, 24, 32]) {
  // Plan §3.8: text of 11 px and targets of 24 px at every zoom (WCAG 2.5.8).
  test(`everything is large enough to read and to hit, and nothing hides anything, with ${people} desks`, async ({ page }) => {
    const stage = await openPlan(page);
    await choose(page, 'People', String(people));
    // Whoever passes by does cover what is there. Here everybody is at their own place.
    await office.show('live', '');
    await untilHome(page);
    const { things, small, says } = await stage.evaluate((el) => {
      const seen = (thing: Element) => {
        const { left, top, width, height } = thing.getBoundingClientRect();
        return { box: [left, top, left + width, top + height], width, height };
      };
      const small: string[] = [];
      const all = ['token__face', 'token__name', 'token__card', 'chip', 'open', 'queue', 'wing', 'question', 'beacon'].map((name) => `.floor-${name}`);
      const things = [...el.querySelectorAll<HTMLElement>(all.join())].flatMap((thing) => {
        const { box, width, height } = seen(thing);
        const whose = thing.closest('button')?.textContent ?? '';
        const button = thing.closest<HTMLElement>('button');
        if (button) {
          const target = seen(button);
          if (Math.min(target.width, target.height) < 23.99) small.push(`target of ${whose}`);
        }
        // Words that are not shown are 1 px large, and those of a wing without room for them are below
        // its name.
        if (width < 2 || height < 2) return [];
        const words = document.createRange();
        words.selectNodeContents(thing);
        if (thing.matches('.floor-wing') && ![...words.getClientRects()].some((line) => line.width > 1 && line.top < box[3] - 1)) return [];
        // An open desk is as large as on the canvas, and what it says has to fit.
        const said = thing.matches('.floor-open') ? [...thing.children].map((part) => seen(part)).filter((part) => part.width > 2) : [];
        if (said.some((part) => part.box[0] < box[0] + 2 || part.box[2] > box[2] - 2)) small.push(`desk for ${whose}`);
        const probe = thing.appendChild(document.createElement('i'));
        probe.style.cssText = 'position: absolute; width: 1000px';
        const scale = probe.getBoundingClientRect().width / 1000;
        probe.remove();
        for (const text of [thing, ...thing.querySelectorAll<HTMLElement>('*')]) {
          const words = [...text.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim());
          if (words && text.offsetWidth > 1 && parseFloat(getComputedStyle(text).fontSize) * scale < 10.99) small.push(`${text.className} of ${whose}`);
        }
        return [{ name: `${thing.className} ${whose || thing.textContent}`, whose, box }];
      });
      return { things, small, says: el.querySelector<HTMLElement>('.floor-open__word')!.offsetWidth > 2 };
    });
    expect(small).toEqual([]);
    // "Open desk", where there is room for that.
    expect(says).toBe(people === 8);
    expect(things.length).toBeGreaterThan(people);
    const hidden = things.flatMap((a, i) =>
      things.slice(i + 1).flatMap((b) => {
        const [w, h] = [0, 1].map((side) => Math.min(a.box[side + 2], b.box[side + 2]) - Math.max(a.box[side], b.box[side]));
        return w > 0.5 && h > 0.5 && !(a.whose && a.whose === b.whose) ? [`${a.name} / ${b.name}: ${w.toFixed(1)} × ${h.toFixed(1)}`] : [];
      }),
    );
    expect(hidden).toEqual([]);
  });
}

// ---------------------------------------------------------------- One for the other

// Issue #12: "Toggling Iso ↔ Plan switches instantaneously with zero lost selections, walks, or
// state."
test('it takes the place of the room in the next frame, in the middle of a walk, and nothing is lost', async ({ page }) => {
  await countGpu(page);
  const stage = await openFloor(page, 'day', 'Shown');
  await office.show('live', 'kai', 800);
  const mia = named(stage, /^Mia/);
  await mia.focus();
  /** Shows the floor from somewhere else, and counts the frames until it is there. */
  const turn = (to: 'Room' | 'Plan') =>
    page
      .getByRole('group', { name: 'View' })
      .getByRole('button', { name: to })
      .evaluate(async (button: HTMLButtonElement, view) => {
        const { draws } = window.__gpu();
        button.click();
        let n = 0;
        do {
          await new Promise((r) => requestAnimationFrame(r));
          n++;
        } while (document.querySelector<HTMLElement>('.floor-overlay')!.dataset.view !== view && n < 100);
        return { frames: n, drawn: window.__gpu().draws > draws };
      }, to === 'Room' ? 'iso' : 'plan');
  /** On which tile Mia is, as her place in the layer says. */
  const tileOf = async (view: 'iso' | 'plan'): Promise<Pt> => {
    const [px, py, base] = await personOf(page, /^Mia/).evaluate((el) => {
      const { e, f } = new DOMMatrix(el.style.transform);
      return [e, f, Number(el.closest<HTMLElement>('.floor-overlay')!.style.getPropertyValue('--floor-base'))];
    });
    const [x, y] = [px / base, py / base];
    if (view === 'plan') return [x / 64, y / 64];
    // Her name is 2 px over her head, and that is 100 px over the floor.
    const [across, down] = [(x - 510) / 36, (y + 2 + 100 - 168) / 18];
    return [(down + across) / 2, (down - across) / 2];
  };
  const [room, tile] = [await stage.screenshot(), await tileOf('iso')];
  for (let i = 0; i < 2; i++) {
    expect(await turn('Plan')).toEqual({ frames: 1, drawn: true });
    await settled(page);
    await expect(mia).toBeFocused();
    await expect(named(stage, KAI)).toHaveAttribute('aria-pressed', 'true');
    const now = await tileOf('plan');
    expect(Math.hypot(now[0] - tile[0], now[1] - tile[1])).toBeLessThan(0.02);
    expect(await turn('Room')).toEqual({ frames: 1, drawn: true });
    await settled(page);
    await expect(mia).toBeFocused();
    expect(await stage.screenshot()).toEqual(room);
  }
  // The room was baked once, however often one looks at the plan.
  await expect(stage).toHaveAttribute('data-builds', '1');
});

test('a view that somebody has moved is there again after a look at the other one', async ({ page }) => {
  const stage = await openFloor(page, 'day', 'Shown');
  const view = () => layerOf(stage).evaluate((el) => el.style.transform);
  for (let i = 0; i < 2; i++) await choose(page, 'Zoom', 'In');
  const { x, y } = (await stage.boundingBox())!;
  await page.mouse.move(x + 60, y + 560);
  await page.mouse.down();
  await page.mouse.move(x + 200, y + 500, { steps: 4 });
  await page.mouse.up();
  await settled(page);
  const moved = await view();
  for (let i = 0; i < 2; i++) {
    await choose(page, 'View', 'Plan');
    expect(await view()).not.toBe(moved);
    await choose(page, 'View', 'Room');
    expect(await view()).toBe(moved);
  }
});

// Issue #12: "a toggle / low-power mode".
test('it is drawn when somebody sets out and when they are back, and not while they walk', async ({ page }) => {
  const count = await countGpu(page);
  /** What has gone to the graphics card so far. */
  const work = async () => {
    const { draws, uploads } = await count();
    return { draws, uploads };
  };
  await openPlan(page);
  await choose(page, 'Scene', 'Done');
  const rest = await work();
  await office.wait(5000);
  await frames(page);
  expect(await work()).toEqual(rest);

  await choose(page, 'Send out', 'One');
  const nora = personOf(page, /^Nora/);
  await office.wait(100);
  await expect(nora).toHaveAttribute('data-walking', 'true');
  const [out, places] = [await work(), new Set<string>()];
  expect(out.draws).toBeGreaterThan(rest.draws);
  for (let i = 0; i < 12; i++) {
    await office.wait(100);
    await frames(page);
    places.add(await nora.evaluate((el) => el.style.transform));
  }
  expect([await work(), places.size]).toEqual([out, 12]);
  await untilHome(page);
  const home = await work();
  expect(home.draws).toBeGreaterThan(out.draws);
  await office.wait(5000);
  await frames(page);
  expect(await work()).toEqual(home);
});

test('with reduced motion nobody walks through it: they fade from one place into the other', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openPlan(page);
  await choose(page, 'Scene', 'Done');
  const nora = personOf(page, /^Nora/);
  const now = () => nora.evaluate((el) => [el.style.transform, Number(el.style.opacity || 1)] as const);
  const [home] = await now();
  await choose(page, 'Send out', 'One');
  const seen: (readonly [string, number])[] = [];
  for (let i = 0; i < 80; i++) {
    seen.push(await now());
    await office.wait(40);
    await frames(page);
  }
  const places = [...new Set(seen.map(([place]) => place))];
  expect([places.length, places[0], (await now())[0]]).toEqual([2, home, home]);
  const strengths = seen.map(([, strength]) => strength);
  expect(Math.min(...strengths)).toBeLessThan(0.5);
  // She changes places while there is next to nothing of her to see.
  for (let i = 1; i < seen.length; i++) if (seen[i][0] !== seen[i - 1][0]) expect(Math.min(strengths[i], strengths[i - 1])).toBeLessThan(0.5);
});
