// Pictures of the office floor (`/__ds/floor`, plan P3), day and night. The graphics card is
// Chrome's software one, so that they are the same on every machine.

import { checkA11y } from '../support/axe';
import { differenceFrom, drawnRoom } from '../support/drawing';
import { choose, openFloor, SOFTWARE_GRAPHICS } from '../support/floor';
import { expect, test } from '../support/test';

test.use({ launchOptions: SOFTWARE_GRAPHICS });

for (const theme of ['day', 'night'] as const) {
  test(`the floor page is accessible, ${theme}`, async ({ page }) => {
    await openFloor(page, theme);
    await checkA11y(page, { name: `floor-${theme}` });
  });

  // Plan P3.3: "Static scene visually matches Office-Iso in both Day and Night lighting."
  test(`the room is the one Office-Iso draws, ${theme}`, async ({ page }) => {
    const stage = await openFloor(page, theme);
    await choose(page, 'Floor plan', 'Drawing');
    const { clear, mean, seam } = await differenceFrom(stage, drawnRoom(theme), theme);
    // What is left is how the edges are smoothed. The upright ones are no more than a quarter of the stage.
    expect(clear).toBeLessThan(0.08);
    expect(mean).toBeLessThan(0.7);
    expect(seam).toBeLessThan(35);
  });

  test(`the office as it opens and with three wings, ${theme}`, async ({ page }) => {
    const stage = await openFloor(page, theme);
    await expect(stage).toHaveScreenshot(`office-${theme}.png`);
    await choose(page, 'People', '32');
    await expect(stage).toHaveScreenshot(`office-three-wings-${theme}.png`);
  });
}
