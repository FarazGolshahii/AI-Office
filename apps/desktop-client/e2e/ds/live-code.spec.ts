// The live code in the desk inspector (plan P2.9 and TC-UI-01), with a stand-in for the office
// service: whoever watches somebody write sees the newest line, and whoever has scrolled up keeps
// their place. TC-UI-01 streams as fast as it gets and measures; here the lines come in runs of
// every length.

import type { Locator, Page } from '@playwright/test';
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

const openCode = async (page: Page) => {
  await openApp(page, office, '/office?panel=inspect&agent=kai', (p) => p.getByRole('dialog', { name: 'Desk inspector: Kai' }));
  return page.getByRole('region', { name: `Streaming edit to ${PATH}` });
};

/** The first and the last line one can see all of. */
const inView = (code: Locator) =>
  code.evaluate((scroller) => {
    const { top } = scroller.getBoundingClientRect();
    const seen = [...scroller.querySelectorAll('.cm-line')].filter((line) => {
      const at = line.getBoundingClientRect();
      return at.top >= top && at.bottom <= top + scroller.clientHeight;
    });
    return { first: seen[0]?.textContent, last: seen[seen.length - 1]?.textContent };
  });

test('the newest line is in view, however many come at once', async ({ page }) => {
  const code = await openCode(page);
  let written = 0;
  // A few lines, more than fit the view, more than are shown at once, and more than are kept.
  for (const more of [30, 1, 3, 100, 300, 1, 1500, 7000, 200, 2]) {
    write(written, (written += more));
    await expect.poll(async () => (await inView(code)).last, { message: `after ${more} more lines, ${written} in all` }).toBe(lineOf(written - 1));
  }
});

test('only the lines around the newest are drawn, however many come at once', async ({ page }) => {
  const code = await openCode(page);
  let written = 0;
  const writeMore = async (more: number) => {
    write(written, (written += more));
    await expect.poll(async () => (await inView(code)).last, { message: `after ${more} more lines, ${written} in all` }).toBe(lineOf(written - 1));
  };
  // The first updates are short ones.
  for (const more of [30, 30, 100]) await writeMore(more);
  await code.locator('.cm-content').evaluate((content) => {
    new MutationObserver(() => {
      const drawn = content.querySelectorAll('.cm-line').length;
      content.dataset.drawn = String(Math.max(drawn, Number(content.dataset.drawn ?? 0)));
    }).observe(content, { childList: true });
  });
  for (const more of [60, 80, 100, 130, 500]) await writeMore(more);
  // 18 are in view. The editor draws 25 more on either side, and adds as many as a step brings.
  expect(Number(await code.locator('.cm-content').getAttribute('data-drawn'))).toBeLessThanOrEqual(18 + 25 + 40);
});

test('new lines do not move what a reader has scrolled up to', async ({ page }) => {
  const code = await openCode(page);
  write(0, 400);
  await expect.poll(async () => (await inView(code)).last).toBe(lineOf(399));
  await code.hover();
  await page.mouse.wheel(0, -2000);
  await expect.poll(async () => (await inView(code)).last).toBe(lineOf(299));
  const seen = await inView(code);
  let written = 400;
  for (const more of [1, 100, 1000]) {
    write(written, (written += more));
    await expect.poll(() => code.evaluate((scroller) => Math.round(scroller.scrollHeight / 20))).toBe(written + 1);
    expect(await inView(code)).toEqual(seen);
  }
  // Back at the end, the view follows again.
  await page.mouse.wheel(0, 40_000);
  await expect.poll(async () => (await inView(code)).last).toBe(lineOf(written - 1));
  write(written, (written += 50));
  await expect.poll(async () => (await inView(code)).last).toBe(lineOf(written - 1));
});
