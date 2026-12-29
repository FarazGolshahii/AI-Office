// Pictures of the office floor (`/__ds/floor`, plan P3), day and night. The graphics card is
// Chrome's software one, so that they are the same on every machine.

import { OFFICE_SCENES, type OfficeScene } from '../../src/office-canvas/fixtures';
import { BURST_MS, VISIT_FADE_MS } from '../../src/office-canvas/pathfinding/walker';
import { PULSE_MS } from '../../src/office-canvas/signals';
import { differenceFrom, drawnOffice } from '../support/drawing';
import { choose, openFloor, settled, SOFTWARE_GRAPHICS, StillOffice, WALKED } from '../support/floor';
import { expect, test } from '../support/test';

test.use({ launchOptions: SOFTWARE_GRAPHICS });

/** Who is selected in which scene. */
const SELECTED: Readonly<Record<OfficeScene, string>> = { kickoff: '', live: 'kai', tap: 'mia', frozen: 'sam', done: '' };

let office: StillOffice;
test.beforeEach(async ({ page }) => {
  office = await StillOffice.of(page);
});

for (const theme of ['day', 'night'] as const) {
  for (const scene of OFFICE_SCENES) {
    // Issue #6: "Static scene visually matches (…) `Office-Iso` in both Day and Night lighting." #7
    // on the board: "All 5 visible states (…), open dashed desks, queue paper stacks, and selection
    // rings match Office-Iso across all Appendix D scenes (kickoff, live, tap, frozen, done)."
    test(`the office in ${scene} is as Office-Iso draws it, ${theme}`, async ({ page }) => {
      const stage = await openFloor(page, theme);
      await office.show(scene, SELECTED[scene]);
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
    await office.wait(PULSE_MS + 200 - landed);
    await choose(page, 'Scene', 'Live');
    await office.wait(landed);
    await settled(page);
    await expect(stage).toHaveScreenshot(`office-signals-${theme}.png`);
  });

  test(`the office with three wings, ${theme}`, async ({ page }) => {
    const stage = await openFloor(page, theme);
    await choose(page, 'People', '32');
    await office.show('live', SELECTED.live);
    await expect(stage).toHaveScreenshot(`office-three-wings-${theme}.png`);
  });
}

// Issue #5: "Reduced-motion floor snapshot passes Playwright visual check." Issue #10: "disables
// pulses/blinks and holds steady visual indicators".
test('with reduced motion Mia is beside Ravi at once, with her bug report, and every signal stands still', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const stage = await openFloor(page);
  await office.show('live', SELECTED.live, VISIT_FADE_MS + BURST_MS / 2);
  await expect(stage).toHaveScreenshot('office-visit-day.png');
});
