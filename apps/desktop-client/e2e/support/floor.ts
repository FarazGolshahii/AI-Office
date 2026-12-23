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

/** Opens the page and waits until the floor is drawn. */
export async function openFloor(page: Page, theme: 'day' | 'night' = 'day'): Promise<Locator> {
  await page.goto(`/#${FLOOR}`);
  await page
    .getByRole('group', { name: 'Theme' })
    .getByRole('button', { name: theme === 'day' ? 'Day' : 'Night' })
    .click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  const stage = stageOf(page);
  await expect(stage).toHaveAttribute('data-state', 'ready');
  await page.waitForFunction(() => document.fonts.status === 'loaded');
  await frames(page);
  return stage;
}
