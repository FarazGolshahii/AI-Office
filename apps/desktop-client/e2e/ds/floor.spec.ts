// Pictures of the office floor (`/__ds/floor`, plan P3), day and night. The graphics card is
// Chrome's software one, so that they are the same on every machine.

import { checkA11y } from '../support/axe';
import { openFloor, SOFTWARE_GRAPHICS } from '../support/floor';
import { test } from '../support/test';

test.use({ launchOptions: SOFTWARE_GRAPHICS });

for (const theme of ['day', 'night'] as const) {
  test(`the floor page is accessible, ${theme}`, async ({ page }) => {
    await openFloor(page, theme);
    await checkA11y(page, { name: `floor-${theme}` });
  });
}
