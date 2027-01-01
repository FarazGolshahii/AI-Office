// Pictures of the office floor (`/__ds/floor`, plan P3), day and night. The graphics card is
// Chrome's software one, so that they are the same on every machine.

import type { Page } from '@playwright/test';
import { OFFICE_SCENES, type OfficeScene } from '../../src/office-canvas/fixtures';
import { BURST_MS, VISIT_FADE_MS } from '../../src/office-canvas/pathfinding/walker';
import { PULSE_MS } from '../../src/office-canvas/signals';
import { checkA11y } from '../support/axe';
import { differenceFrom, drawnOffice } from '../support/drawing';
import { choose, openFloor, settled, SOFTWARE_GRAPHICS } from '../support/floor';
import { expect, test } from '../support/test';

test.use({ launchOptions: SOFTWARE_GRAPHICS });

/** Every so many ms all pulses and rack lights begin afresh together: then no ring is to be seen and every light is full on. */
const ROUND = 11_200;
/** In "live" and "tap" Mia has been on her way for this long, in ms: she takes her first step. */
const WALKED = 108;
/** Who is selected in which scene. */
const SELECTED: Readonly<Record<OfficeScene, string>> = { kickoff: '', live: 'kai', tap: 'mia', frozen: 'sam', done: '' };
const nameOf = (id: string) => (id ? id[0].toUpperCase() + id.slice(1) : 'Nobody');

/** What the office's clock says. It stands still. */
let now: number;
// Set before the page is open: one that gets this clock later sees the times of its frames run back.
test.beforeEach(({ page }) => page.clock.setFixedTime((now = ROUND * Math.ceil(Date.UTC(2026, 0, 5, 9) / ROUND))));

/** Shows a scene `walked` ms after its walks began, with all its signals at rest. */
async function show(page: Page, scene: OfficeScene, walked = WALKED): Promise<void> {
  await choose(page, 'Selected', nameOf(SELECTED[scene]));
  await choose(page, 'Scene', nameOf(scene));
  // Whoever is stuck has blinked by the time the walks begin again.
  await page.clock.setFixedTime((now += ROUND) - walked);
  await choose(page, 'Scene', nameOf(scene));
  await page.clock.setFixedTime(now);
  await settled(page);
}

for (const theme of ['day', 'night'] as const) {
  test(`the floor page is accessible, ${theme}`, async ({ page }) => {
    await openFloor(page, theme);
    await checkA11y(page, { name: `floor-${theme}` });
  });

  for (const scene of OFFICE_SCENES) {
    // Plan P3.3: "Static scene visually matches Office-Iso in both Day and Night lighting." #7 on the
    // board: "All 5 visible states (…), open dashed desks, queue paper stacks, and selection rings match
    // Office-Iso across all Appendix D scenes (kickoff, live, tap, frozen, done)."
    test(`the office in ${scene} is as Office-Iso draws it, ${theme}`, async ({ page }) => {
      const stage = await openFloor(page, theme);
      await show(page, scene);
      await expect(stage).toHaveScreenshot(`office-${scene}-${theme}.png`);
      // The drawing has some of the furniture in other places.
      await choose(page, 'Floor plan', 'Drawing');
      const { wrong, mean, seam } = await differenceFrom(stage, drawnOffice(scene, theme, SELECTED[scene], WALKED), theme);
      // Of 580,000 px. A pile of papers or a rack light that is missing makes it more than 100.
      expect(wrong).toBeLessThan(70);
      // The rest is how edges are smoothed. The upright ones are no more than a quarter of the stage.
      expect(mean).toBeLessThan(0.9);
      expect(seam).toBeLessThan(35);
    });
  }

  // Plan P3.9: rings of the pulse, a beacon in the middle of a blink, rack lights that fade and the
  // four specks of Mia's bug report, which has just landed.
  test(`the signals of the office, ${theme}`, async ({ page }) => {
    const stage = await openFloor(page, theme);
    const landed = 500;
    await page.clock.setFixedTime((now += PULSE_MS + 200 - landed));
    await choose(page, 'Scene', 'Live');
    await page.clock.setFixedTime((now += landed));
    await settled(page);
    await expect(stage).toHaveScreenshot(`office-signals-${theme}.png`);
  });

  test(`the office with three wings, ${theme}`, async ({ page }) => {
    const stage = await openFloor(page, theme);
    await choose(page, 'People', '32');
    await show(page, 'live');
    await expect(stage).toHaveScreenshot(`office-three-wings-${theme}.png`);
  });
}

// Plan P3.7: "Reduced-motion floor snapshot passes Playwright visual check." Plan P3.9: "disables
// pulses/blinks and holds steady visual indicators".
test('with reduced motion Mia is beside Ravi at once, with her bug report, and every signal stands still', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const stage = await openFloor(page);
  await show(page, 'live', VISIT_FADE_MS + BURST_MS / 2);
  await expect(stage).toHaveScreenshot('office-visit-day.png');
});
