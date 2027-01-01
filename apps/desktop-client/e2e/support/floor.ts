// The office floor on its own (`/__ds/floor`, plan P3).

import type { Locator, Page } from '@playwright/test';
import { frames } from './app';
import { expect } from './test';

/** Draws the same picture on every machine, with or without a graphics card. */
export const SOFTWARE_GRAPHICS = { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] };
/** The machine's own graphics card. Without one, as in CI, Chrome needs leave to do without. */
export const ANY_GRAPHICS = { args: ['--enable-unsafe-swiftshader'] };

export const FLOOR = '/__ds/floor';

export const stageOf = (page: Page): Locator => page.getByRole('region', { name: 'Office floor' });

/** Opens the page and waits until the room is on the floor. */
export async function openFloor(page: Page, theme: 'day' | 'night' = 'day'): Promise<Locator> {
  await page.goto(`/#${FLOOR}`);
  await choose(page, 'Theme', theme === 'day' ? 'Day' : 'Night');
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await page.waitForFunction(() => document.fonts.status === 'loaded');
  return stageOf(page);
}

/** Presses one of the page's buttons and waits until the floor shows what it asks for. */
export async function choose(page: Page, group: string, button: string): Promise<void> {
  const control = page.getByRole('group', { name: group }).getByRole('button', { name: button, exact: true });
  await expect(control).toBeVisible();
  await expect(control).toBeEnabled();
  // Dispatch click directly so an active SwiftShader render loop cannot starve Playwright's compositor-stability wait.
  await control.dispatchEvent('click');
  await settled(page);
}

/** Waits until the canvas shows the room as it was last asked for. */
export async function settled(page: Page): Promise<void> {
  // The page learns of a change in the frame after it.
  await frames(page);
  const stage = stageOf(page);
  await expect(stage).toHaveAttribute('data-state', 'ready');
  await expect(stage).toHaveAttribute('data-pending', 'false');
  await frames(page);
}
