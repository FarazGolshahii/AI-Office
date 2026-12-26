// The live code in the desk inspector (plan P2.9 and TC-UI-01), with a stand-in for the office
// service: whoever watches somebody write sees the newest line. TC-UI-01 streams as fast as it gets
// and measures; here the lines come in runs of every length.

import type { Page } from '@playwright/test';
import { officeScene } from '../../src/office-canvas/fixtures';
import { openApp } from '../support/app';
import { SOFTWARE_GRAPHICS, STILL } from '../support/floor';
import { startStandIn, type StandIn } from '../support/standin';
import { expect, test } from '../support/test';

test.use({ launchOptions: SOFTWARE_GRAPHICS });

let office: StandIn;
test.beforeEach(async () => {
  office = await startStandIn(officeScene('live', 8, STILL), STILL);
});
test.afterEach(() => office.stop());

const PATH = 'src/board.ts';
const lineOf = (n: number) => `const row${n} = rows.filter((row) => row.rank > ${n % 97});`;
/** Kai writes the lines from `from` to before `to`. */
const write = (from: number, to: number) => {
  const delta_text = Array.from({ length: to - from }, (_, i) => `${lineOf(from + i)}\n`).join('');
  office.send([{ type: 'TokenStreamChunk', agent_id: 'kai', task_id: 'tsk_7', stream_type: 'CODE', path: PATH, delta_text }]);
};

/** The last line one can see all of. */
const lastInView = (page: Page) =>
  page.getByRole('region', { name: `Streaming edit to ${PATH}` }).evaluate((scroller) => {
    const end = scroller.getBoundingClientRect().top + scroller.clientHeight;
    const seen = [...scroller.querySelectorAll('.cm-line')].filter((line) => line.getBoundingClientRect().bottom <= end);
    return seen[seen.length - 1]?.textContent;
  });

test('the newest line is in view, however many come at once', async ({ page }) => {
  await openApp(page, office, '/office?panel=inspect&agent=kai', (p) => p.getByRole('dialog', { name: 'Desk inspector: Kai' }));
  let written = 0;
  // A few lines, more than fit the view, more than are shown at once, and more than are kept.
  for (const more of [30, 1, 3, 100, 300, 1, 1500, 7000, 200, 2]) {
    write(written, (written += more));
    await expect.poll(() => lastInView(page), { message: `after ${more} more lines, ${written} in all` }).toBe(lineOf(written - 1));
  }
});
