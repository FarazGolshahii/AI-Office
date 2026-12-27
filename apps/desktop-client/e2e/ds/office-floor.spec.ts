// The floor where it belongs, on the Office screen (plan P3.10), with a stand-in for the office
// service. Issue #11: "keeping identical interactive behavior (picking agents, hiring at open desks,
// clicking hotspots, day/night toggle, zoom HUD)". What the floor looks like at every zoom, and how
// people walk on it, is in the other floor specs.

import type { Locator, Page } from '@playwright/test';
import { ZOOM_MAX } from '../../src/office-canvas/camera';
import { officeScene } from '../../src/office-canvas/fixtures';
import type { Alert, ServerEvent } from '../../src/protocol';
import { frames, goTo, openApp, settle } from '../support/app';
import { checkA11y } from '../support/axe';
import { SOFTWARE_GRAPHICS, STILL } from '../support/floor';
import { countGpu } from '../support/gpu';
import { startStandIn, type StandIn } from '../support/standin';
import { expect, test } from '../support/test';

test.use({ launchOptions: SOFTWARE_GRAPHICS });

const STUCK: Alert = {
  id: 'alr_1',
  project_id: '',
  severity: 'CRITICAL',
  alert_type: 'FAILURE_LOOP',
  title: 'Failure loop on TSK-11',
  message: 'Mia rejected TSK-11 three times. Automatic routing stopped.',
  actions: [],
  task_id: 'tsk_11',
  agent_id: 'ravi',
  approval_id: null,
  status: 'OPEN',
  dedupe_key: 'FAILURE_LOOP:tsk_11',
  details: null,
  created_at: STILL,
  resolved_at: null,
};
/** People at work, somebody new at each of the times in `hires`, and an alert over the floor. */
const atWork = (hires: readonly number[] = []) => ({ ...officeScene('live', 8, STILL, hires), alerts: { alr_1: STUCK } });

let office: StandIn;
test.beforeEach(async () => {
  office = await startStandIn(atWork(), STILL);
});
test.afterEach(() => office.stop());

const title = (page: Page) => page.getByRole('heading', { name: 'Office floor' });
const open = (page: Page) => openApp(page, office, '/office', title);
const stageOf = (page: Page) => page.locator('.stage');
const named = (page: Page, name: string | RegExp) => stageOf(page).getByRole('button', { name });
const picture = (page: Page) => stageOf(page).getByRole('img', { name: /^Office floor with/ });
const inspector = (page: Page) => page.getByRole('tabpanel', { name: 'Inspector' });
const zoomBy = (page: Page, way: 'in' | 'out') => page.getByRole('button', { name: `Zoom ${way}` });
/** Where the floor is on the stage, as the layer's style says. */
const viewOf = (page: Page) => page.locator('.floor-overlay').evaluate((el) => (el as HTMLElement).style.transform);
const zoomOf = async (page: Page) => Number(/scale\((.+)\)/.exec(await viewOf(page))?.[1]);

/** Waits until the floor shows what was just asked for. */
async function drawn(page: Page): Promise<void> {
  // The floor learns of it in the next frame.
  await frames(page);
  await settle(page);
}

/** Waits until the floor has come to rest on the stage. */
async function atRest(page: Page): Promise<string> {
  let view = await viewOf(page);
  await expect
    .poll(async () => {
      const before = view;
      await frames(page);
      return (view = await viewOf(page)) === before;
    })
    .toBe(true);
  return view;
}

/** A click, on a button that is switched off as well. */
const press = (button: Locator) => button.click({ force: true });

/** Clicks the floor itself, so many px below the middle of a name or a chip. */
async function clickBelow(page: Page, what: Locator, px: number): Promise<void> {
  const { x, y, width, height } = (await what.boundingBox())!;
  await page.mouse.click(x + width / 2, y + height + px);
}

/** Shows the room or the plan of it. */
const lookAt = async (page: Page, view: 'Isometric' | 'Plan') => {
  await page.getByRole('button', { name: `${view} view` }).click();
  await expect(page.locator('.floor-overlay')).toHaveAttribute('data-view', view === 'Plan' ? 'plan' : 'iso');
  await drawn(page);
};

// ---------------------------------------------------------------- What it looks like

for (const theme of ['day', 'night'] as const) {
  for (const view of ['Isometric', 'Plan'] as const) {
    test(`the Office screen, ${theme}${view === 'Plan' ? ', with the plan of the office' : ''}`, async ({ page }) => {
      await open(page);
      await named(page, /^Kai/).click();
      await page.getByRole('button', { name: `${theme === 'day' ? 'Day' : 'Night'} lighting` }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      if (view === 'Plan') await lookAt(page, view);
      await drawn(page);
      await expect(page).toHaveScreenshot(`office-${view === 'Plan' ? 'plan-' : ''}${theme}.png`, { fullPage: true });
    });
  }
}

for (const [state, prepare] of [
  ['day', async () => {}],
  ['night', (page: Page) => page.getByRole('button', { name: 'Night lighting' }).click()],
  ['reduced motion', (page: Page) => page.emulateMedia({ reducedMotion: 'reduce' })],
  ['somebody selected', (page: Page) => named(page, /^Kai/).click()],
  ['the plan, day', (page: Page) => lookAt(page, 'Plan')],
  ['the plan, night', (page: Page) => page.getByRole('button', { name: 'Night lighting' }).click().then(() => lookAt(page, 'Plan'))],
] as const) {
  // Issue #11: "verify 0 `axe` violations".
  test(`axe has nothing to say about it: ${state}`, async ({ page }) => {
    await open(page);
    await prepare(page);
    await drawn(page);
    await checkA11y(page, { name: state, strict: true });
  });
}

// Issue #8: "consult lines". The bubble of a question is a button. It has no place of its own in the
// layout of the floor, so that it has to find one.
for (const view of ['Isometric', 'Plan'] as const) {
  test(`questions hide nothing and nothing hides them, whoever asks whom: ${view.toLowerCase()} view`, async ({ page }) => {
    const { agents, ...rest } = atWork();
    const people = Object.values(agents);
    // Only somebody who works has an open question.
    office.restart({ ...rest, alerts: {}, agents: Object.fromEntries(people.map((agent) => [agent.id, { ...agent, state: 'CODING' as const }])) });
    await open(page);
    await lookAt(page, view);
    // Everybody asks somebody at the same time. After so many rounds everybody has asked everybody.
    for (let round = 1; round < people.length; round++) {
      const asks = people.map((from, i): ServerEvent => {
        const to = people[(i + round) % people.length];
        const what = { id: `cns_${round}_${i}`, project_id: '', from_agent_id: from.id, to_agent_id: to.id, task_id: null, question: `round ${round}?` };
        return { type: 'ConsultStarted', consult: { ...what, answer: null, asked_at: STILL + round, answered_at: null, cost_usd: 0 } };
      });
      office.send(asks);
      await expect(named(page, new RegExp(`: round ${round}\\?$`))).toHaveCount(people.length);
      await drawn(page);
      const hidden = await page.locator('.floor-overlay').evaluate((layer) => {
        const boxOf = (el: Element) => el.getBoundingClientRect();
        const stage = boxOf(layer.closest('.stage')!);
        const things = [...layer.querySelectorAll('button, .floor-token__name, .floor-queue, .floor-wing')].filter((el) => boxOf(el).width > 2);
        return [...layer.querySelectorAll('.floor-question')].flatMap((question) => {
          const q = boxOf(question);
          const over = things.filter((thing) => {
            const t = boxOf(thing);
            return thing !== question && Math.min(q.right, t.right) - Math.max(q.left, t.left) > 0.1 && Math.min(q.bottom, t.bottom) - Math.max(q.top, t.top) > 0.1;
          });
          const inside = q.left >= stage.left && q.right <= stage.right && q.top >= stage.top && q.bottom <= stage.bottom;
          const what = question.getAttribute('aria-label');
          return [...over.map((thing) => `${what} / ${thing.textContent}`), ...(inside ? [] : [`${what} is off the stage`])];
        });
      });
      expect(hidden).toEqual([]);
    }
  });
}

/** How far from what it leads to the line of whoever waits ends, in px. */
async function missedBy(page: Page, who: RegExp, goal: RegExp): Promise<number> {
  // Both in one go: the whole stage moves when the notice of a lost connection comes or goes.
  return named(page, who).evaluate((name, there) => {
    const path = name.closest('.floor-person')!.nextElementSibling!.querySelector('path')!;
    const { x, y } = path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM()!);
    const box = there!.getBoundingClientRect();
    return Math.max(box.left - x, x - box.right, box.top - y, y - box.bottom, 0);
  }, await named(page, goal).elementHandle());
}

// ADR-0004: "The floor draws a dotted link from a waiting agent to whatever it waits on (a colleague,
// a slot or you)." On a small floor names and chips are larger next to it, and some move aside.
for (const view of ['Isometric', 'Plan'] as const) {
  test(`the line of whoever waits leads to what they wait for on every floor: ${view.toLowerCase()} view`, async ({ page }) => {
    /** Kai waits for you, Omar for a slot and Sara for Ravi. */
    const waiting = (staff: number) => {
      const { agents, ...rest } = officeScene('live', staff, STILL);
      return { ...rest, agents: { ...agents, kai: { ...agents.kai, state: 'PAUSED_HITL' as const }, omar: { ...agents.omar, state: 'WAITING_SLOT' as const } } };
    };
    office.restart(waiting(8));
    await open(page);
    await lookAt(page, view);
    for (const staff of [8, 16, 24, 32]) {
      office.restart(waiting(staff));
      // Sam has no desk.
      await expect(page.locator('.floor-person')).toHaveCount(staff + 1);
      await drawn(page);
      for (const [who, goal, near] of [
        [/^Kai/, /^You/, 1],
        [/^Omar/, /^Sandbox/, 1],
        // Heads are a little below their names.
        [/^Sara/, /^Ravi.*, Backend, /, 6],
      ] as const) {
        expect(await missedBy(page, who, goal), `${who} of ${staff}`).toBeLessThan(near);
      }
    }
  });
}

// ---------------------------------------------------------------- What one can do

test('people are picked by their name and by what is drawn below it, and the side panel shows them', async ({ page }) => {
  await open(page);
  // Nobody is picked: the panel shows who needs help.
  await expect(inspector(page)).toContainText('Ravi');
  await named(page, /^Omar/).click();
  await expect(named(page, /^Omar/)).toHaveAttribute('aria-pressed', 'true');
  await expect(inspector(page)).toContainText('Omar');
  // Her head: Mia's name hides some of the rest.
  await clickBelow(page, named(page, /^Lena/), 16);
  await expect(named(page, /^Lena/)).toHaveAttribute('aria-pressed', 'true');
  await expect(named(page, /^Omar/)).toHaveAttribute('aria-pressed', 'false');
  await expect(inspector(page)).toContainText('Lena');
  await named(page, /^Kai/).press('Enter');
  await expect(inspector(page)).toContainText('Kai');
});

test('an open desk asks who should sit there, by its chip and by its outline', async ({ page }) => {
  await open(page);
  for (const [desk, act] of [
    ['E1', (chip: Locator) => chip.click()],
    ['E2', (chip: Locator) => clickBelow(page, chip, 14)],
  ] as const) {
    await act(named(page, `Hire someone for open desk ${desk}`));
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`#/office\\?dialog=hire&step=1&slot=${desk}$`));
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
});

for (const [place, route] of [
  ['Your desk', '/desk'],
  ['Sprint board', '/board'],
  ['Library', '/library'],
  ['Sandbox · 1 of 2 busy', '/settings#sandbox'],
] as const) {
  test(`${place.split(' ·')[0]} leads to its page`, async ({ page }) => {
    await open(page);
    await named(page, place).click();
    await expect(page).toHaveURL((url) => url.hash === `#${route}`);
  });
}

// The Floor artboard has "Ravi is stuck on TSK-108. Open alerts" over his desk.
test('the sign over a desk that needs you leads to what is wrong there', async ({ page }) => {
  await open(page);
  await expect(named(page, /is stuck on/)).toHaveCount(0);
  await lookAt(page, 'Plan');
  const sign = named(page, 'Ravi is stuck on TSK-11. Open alerts');
  await sign.click();
  await expect(page).toHaveURL((url) => url.hash === '#/office?panel=alerts&alert=alr_1');
  const alerts = page.getByRole('dialog', { name: 'Alerts and approvals' });
  await expect(alerts).toContainText(STUCK.title);
  await page.keyboard.press('Escape');
  await expect(alerts).toHaveCount(0);
  await expect(sign).toBeFocused();
});

test('the zoom buttons go from the whole floor to 125 % and back, and say where that ends', async ({ page }) => {
  await open(page);
  const whole = await viewOf(page);
  const ends = async () => Promise.all((['out', 'in'] as const).map((way) => zoomBy(page, way).getAttribute('aria-disabled')));
  expect(await ends()).toEqual(['true', 'false']);
  for (const [way, zoom, there] of [
    ['in', 1.12, ['false', 'false']],
    ['in', 1.25, ['false', 'true']],
    // Nothing happens at the end.
    ['in', 1.25, ['false', 'true']],
    ['out', 1.12, ['false', 'false']],
    ['out', 1, ['true', 'false']],
    ['out', 1, ['true', 'false']],
  ] as const) {
    await press(zoomBy(page, way));
    await expect.poll(() => zoomOf(page)).toBe(zoom);
    expect(await ends()).toEqual(there);
  }
  expect(await viewOf(page)).toBe(whole);

  // A floor that was only dragged aside is as large as it was, and "Zoom out" brings it back.
  // Beside the room, where nothing lies over the floor.
  const { x, y, height } = (await stageOf(page).boundingBox())!;
  await page.mouse.move(x + 60, y + height - 160);
  await page.mouse.down();
  await page.mouse.move(x + 180, y + height - 190, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => viewOf(page)).not.toBe(whole);
  await atRest(page);
  expect([await zoomOf(page), await ends()]).toEqual([1, ['false', 'false']]);
  await press(zoomBy(page, 'out'));
  await expect.poll(() => viewOf(page)).toBe(whole);
  expect(await ends()).toEqual(['true', 'false']);
});

test('the floor is as one left it after a look at another page', async ({ page }) => {
  await open(page);
  await named(page, /^Kai/).click();
  await stageOf(page).hover();
  await page.mouse.wheel(0, -300);
  await expect.poll(() => zoomOf(page)).toBeGreaterThan(1.2);
  const view = await atRest(page);
  await goTo(page, '/board', (p) => p.getByRole('heading', { name: 'Sprint board', exact: true }));
  await expect(stageOf(page)).toHaveCount(0);
  await goTo(page, '/office', title);
  expect(await viewOf(page)).toBe(view);
  await expect(zoomBy(page, 'out')).toHaveAttribute('aria-disabled', 'false');
  await expect(named(page, /^Kai/)).toHaveAttribute('aria-pressed', 'true');
});

// WCAG 2.4.11. The alert and the buttons for view, light and zoom lie over the floor.
for (const view of ['Isometric', 'Plan'] as const) {
  for (const zoom of [1, ZOOM_MAX]) {
    test(`nothing that gets the focus hides under what lies over the floor: ${view.toLowerCase()} view, zoom ${zoom}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await open(page);
      await lookAt(page, view);
      await expect(page.getByRole('button', { name: /^Failure loop on TSK-11/ })).toBeVisible();
      await stageOf(page).hover();
      if (zoom > 1) for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -400);
      await expect.poll(() => zoomOf(page)).toBe(zoom);
      await page.getByRole('button', { name: 'Isometric view' }).focus();
      const hidden: string[] = [];
      const names = await named(page, /./).count();
      // Everybody, two open desks and five places, and in the plan the sign over Ravi's desk.
      const onFloor = 8 + 2 + 5 + (view === 'Plan' ? 1 : 0);
      // Backwards through everything on the floor: it comes before the buttons.
      for (let i = 0; i < onFloor; i++) {
        await page.keyboard.press('Shift+Tab');
        await frames(page);
        const found = await page.evaluate(() => {
          const [focus, stage] = [document.activeElement!, document.querySelector('.stage')!];
          const at = focus.getBoundingClientRect();
          const all = stage.getBoundingClientRect();
          const under = [...document.querySelectorAll('.stage__hud, .stage__alert')].filter((cover) => {
            const c = cover.getBoundingClientRect();
            return at.left < c.right && at.right > c.left && at.top < c.bottom && at.bottom > c.top;
          });
          const inside = at.left >= all.left && at.right <= all.right && at.top >= all.top && at.bottom <= all.bottom;
          return { name: focus.textContent!, onFloor: !!focus.closest('.floor-overlay'), under: under.length, inside };
        });
        if (!found.onFloor || found.under || !found.inside) hidden.push(JSON.stringify(found));
      }
      expect(hidden).toEqual([]);
      // What is on the floor, two buttons each for the view, the light and the zoom, and the alert.
      expect(names).toBe(onFloor + 7);
    });
  }
}

// Issue #12: "a subtle Iso / Plan view toggle in the floor HUD (persisted in UI preferences)".
test('the plan of the office is there at a click, with whoever was picked, and again the next time', async ({ page }) => {
  await open(page);
  const pressed = async () => Promise.all((['Isometric', 'Plan'] as const).map((view) => page.getByRole('button', { name: `${view} view` }).getAttribute('aria-pressed')));
  const view = () => page.locator('.floor-overlay').getAttribute('data-view');
  expect([await pressed(), await view()]).toEqual([['true', 'false'], 'iso']);
  await named(page, /^Kai/).click();
  await lookAt(page, 'Plan');
  expect([await pressed(), await view()]).toEqual([['false', 'true'], 'plan']);
  await expect(named(page, /^Kai/)).toHaveAttribute('aria-pressed', 'true');
  await expect(inspector(page)).toContainText('Kai');
  // In the plan one picks people, opens places and hires, too.
  await named(page, /^Omar/).click();
  await expect(inspector(page)).toContainText('Omar');
  await named(page, 'Open desk E1, hire someone for it').click();
  await expect(page).toHaveURL(/#\/office\?dialog=hire&step=1&slot=E1$/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // On another page and back, and after the app was closed.
  await goTo(page, '/board', (p) => p.getByRole('heading', { name: 'Sprint board', exact: true }));
  await goTo(page, '/office', title);
  expect([await pressed(), await view()]).toEqual([['false', 'true'], 'plan']);
  await page.reload();
  await settle(page, title(page));
  expect([await pressed(), await view()]).toEqual([['false', 'true'], 'plan']);
  await lookAt(page, 'Isometric');
  await page.reload();
  await settle(page, title(page));
  expect([await pressed(), await view()]).toEqual([['true', 'false'], 'iso']);
});

// ---------------------------------------------------------------- What the office tells it

test('a walk, a hire and a fresh start of the service show up on the floor', async ({ page }) => {
  await open(page);
  const at = async (name: RegExp) => {
    const box = (await named(page, name).boundingBox())!;
    return [Math.round(box.x + box.width / 2), Math.round(box.y)];
  };
  const [desk, seat] = [await at(/^Mia/), (slot: string) => office.snapshot.layout.desk_slots.find((s) => s.id === slot)!.seat];
  let now = STILL;
  office.send([
    {
      type: 'AgentWalkTriggered',
      agent_id: 'mia',
      to_agent_id: 'ravi',
      from_desk: seat('B3'),
      to_desk: seat('B2'),
      handoff_id: null,
      handoff_type: 'QA_REJECT',
      escalation: false,
      label: 'Bug report · TSK-11 → Ravi',
      path_nodes: null,
    },
  ]);
  // She sets out as soon as the floor knows, and time goes by.
  await expect
    .poll(async () => {
      await page.clock.setFixedTime((now += 100));
      await frames(page);
      return named(page, /^Mia → Ravi/).count();
    })
    .toBe(1);
  await page.clock.setFixedTime((now += 500));
  await expect.poll(() => at(/^Mia/)).not.toEqual(desk);

  office.change(atWork([now]), now);
  await expect(picture(page)).toHaveAccessibleName('Office floor with 10 people at 18 desks');
  await expect(named(page, /^Ana/)).toBeVisible();
  await drawn(page);
  // The wing is there, and everything fits the stage again.
  await expect.poll(() => zoomOf(page)).toBeCloseTo(0.7313, 3);

  // The service comes back with an office of eight, and nobody is on their way.
  office.restart(atWork());
  await expect(picture(page)).toHaveAccessibleName('Office floor with 9 people at 10 desks', { timeout: 20_000 });
  await drawn(page);
  await page.clock.setFixedTime((now += 500));
  await expect.poll(() => at(/^Mia/)).toEqual(desk);
  await expect(named(page, /^Mia → Ravi/)).toHaveCount(0);
});

// The service sends its whole state afresh. What the floor knows of walls and desks is new then, too.
test('after a fresh start with more wings, people walk into them', async ({ page }) => {
  await open(page);
  office.restart({ ...officeScene('live', 16, STILL), alerts: {} });
  await expect(picture(page)).toHaveAccessibleName('Office floor with 17 people at 18 desks', { timeout: 20_000 });
  await drawn(page);
  const slots = office.snapshot.layout.desk_slots;
  const [from, to] = ['kai', slots.find((s) => s.id === 'E8')!.agent_id!];
  const { name } = office.snapshot.agents.find((a) => a.id === to)!;
  const between = async () => {
    const [a, b] = await Promise.all([/^Kai/, new RegExp(`^${name}`)].map(async (who) => (await named(page, who).boundingBox())!));
    return Math.hypot(a.x + a.width / 2 - b.x - b.width / 2, a.y - b.y);
  };
  expect(await between()).toBeGreaterThan(300);
  const seat = (id: string) => slots.find((s) => s.agent_id === id)!.seat;
  office.send([
    {
      type: 'AgentWalkTriggered',
      agent_id: from,
      to_agent_id: to,
      from_desk: seat(from),
      to_desk: seat(to),
      handoff_id: null,
      handoff_type: 'CODE_SUBMIT',
      escalation: false,
      label: `Code for review · TSK-7 → ${name}`,
      path_nodes: null,
    },
  ]);
  // By the office's clock, however long the browser takes for a frame.
  let apart = Infinity;
  for (let now = STILL; apart >= 60 && now < STILL + 30_000; ) {
    await page.clock.setFixedTime((now += 400));
    await frames(page);
    apart = await between();
  }
  expect(apart).toBeLessThan(60);
});

test('an office without anybody offers to hire, and has nothing to zoom', async ({ page }) => {
  office.restart({ ...atWork(), agents: {}, alerts: {} });
  await open(page);
  await expect(stageOf(page).getByText('The floor is empty')).toBeVisible();
  for (const way of ['in', 'out'] as const) {
    await expect(zoomBy(page, way)).toHaveAttribute('aria-disabled', 'true');
    await press(zoomBy(page, way));
  }
  await stageOf(page).getByRole('button', { name: 'Hire agent' }).click();
  await expect(page).toHaveURL(/#\/office\?dialog=hire&step=1$/);
});

// ---------------------------------------------------------------- When it cannot be drawn

/** Until `window.graphics` is true the browser has none of these. */
const withoutGraphics = (page: Page, missing = ['webgl', 'webgl2']) =>
  page.addInitScript((missing) => {
    for (const { prototype } of [HTMLCanvasElement, OffscreenCanvas]) {
      const { getContext } = prototype as { getContext: (type: string, options?: unknown) => unknown };
      Object.assign(prototype, {
        getContext(this: HTMLCanvasElement, type: string, options?: unknown) {
          return missing.includes(type) && !('graphics' in window) ? null : getContext.call(this, type, options);
        },
      });
    }
  }, missing);

test('without graphics it says so, everything else works, and it can be tried again', async ({ page }) => {
  await withoutGraphics(page);
  await open(page);
  const notice = stageOf(page).getByRole('status');
  await expect(notice).toContainText('The floor could not be drawn');
  await expect(page).toHaveScreenshot('office-no-graphics.png', { fullPage: true });
  await checkA11y(page, { name: 'no graphics', strict: true });
  await named(page, /^Omar/).click();
  await expect(inspector(page)).toContainText('Omar');
  await zoomBy(page, 'in').click();
  await expect.poll(() => zoomOf(page)).toBeGreaterThan(1);

  const again = notice.getByRole('button', { name: 'Try again' });
  await again.click();
  await expect(again).not.toHaveAttribute('aria-busy', 'true');
  await expect(notice).toBeVisible();
  await page.evaluate(() => Object.assign(window, { graphics: true }));
  await again.press('Enter');
  await expect(notice).toHaveCount(0);
  await expect(picture(page).locator('canvas')).toHaveCount(1);
  // The button is gone. The keyboard goes on from the floor.
  await expect(picture(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(named(page, /^Nora/)).toBeFocused();
});

// ADR-0028: "WebGL2 first". PixiJS alone would go on with less, and with jagged edges.
test('the first WebGL is not enough', async ({ page }) => {
  await withoutGraphics(page, ['webgl2']);
  await open(page);
  const notice = stageOf(page).getByRole('status');
  await expect(notice).toContainText('The floor could not be drawn');
  await expect(picture(page).locator('canvas')).toHaveCount(0);
  await page.evaluate(() => Object.assign(window, { graphics: true }));
  await notice.getByRole('button', { name: 'Try again' }).click();
  await expect(notice).toHaveCount(0);
  await expect(picture(page).locator('canvas')).toHaveCount(1);
});

test('a graphics context that does not come back is replaced when one asks for it', async ({ page }) => {
  await open(page);
  await picture(page)
    .locator('canvas')
    .evaluate((canvas) => {
      const gl = (canvas as HTMLCanvasElement).getContext('webgl2')!;
      const { loseContext } = gl.getExtension('WEBGL_lose_context')!;
      loseContext.call(gl.getExtension('WEBGL_lose_context'));
    });
  const notice = stageOf(page).getByRole('status');
  await expect(notice).toContainText('The floor could not be drawn', { timeout: 10_000 });
  await notice.getByRole('button', { name: 'Try again' }).click();
  await expect(notice).toHaveCount(0);
  await drawn(page);
});

// ---------------------------------------------------------------- What it costs

test('an office in which nothing happens draws nothing', async ({ page }) => {
  const count = await countGpu(page);
  // Here the clock runs, and nobody has anything to do.
  const now = Date.now();
  office.restart(officeScene('done', 8, now));
  await page.goto(`/?${new URLSearchParams({ daemon: office.url, token: office.token })}#/office`);
  await settle(page, title(page));
  await drawn(page);
  await page.waitForTimeout(500);
  const before = await count();
  await page.waitForTimeout(2500);
  const after = await count();
  expect([after.draws - before.draws, after.uploads - before.uploads, after.frames - before.frames]).toEqual([0, 0, 0]);
});

test('it leaves nothing behind, however often one comes and goes', async ({ page }) => {
  const count = await countGpu(page);
  await open(page);
  const visits = [];
  for (let i = 0; i < 4; i++) {
    await goTo(page, '/board', (p) => p.getByRole('heading', { name: 'Sprint board', exact: true }));
    const away = await count();
    await goTo(page, '/office', title);
    const { contexts, objects, listeners, observers } = await count();
    visits.push({ away: [away.contexts, away.objects, away.listeners, away.observers], here: [contexts, objects, listeners, observers] });
  }
  expect(visits[0].away.slice(0, 2)).toEqual([0, 0]);
  expect(visits[0].here[0]).toBe(1);
  for (const visit of visits.slice(1)) expect(visit).toEqual(visits[0]);
});
