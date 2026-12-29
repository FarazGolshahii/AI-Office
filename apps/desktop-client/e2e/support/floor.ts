// The office floor on its own (`/__ds/floor`, plan P3).

import type { Locator, Page } from '@playwright/test';
import type { OfficeScene } from '../../src/office-canvas/fixtures';
import { frames } from './app';
import { expect } from './test';

/** Draws the same picture on every machine, with or without a graphics card. */
export const SOFTWARE_GRAPHICS = { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] };
/** The machine's own graphics card. Without one, as in CI, Chrome needs leave to do without. */
export const ANY_GRAPHICS = { args: ['--enable-unsafe-swiftshader'] };

export const FLOOR = '/__ds/floor';

export const stageOf = (page: Page): Locator => page.getByRole('region', { name: 'Office floor' });

/**
 * To compare two pictures byte by byte: Chrome does not paint the gradient behind the canvas in
 * quite the same colours every time.
 */
export const onWhite = (stage: Locator) => stage.evaluate((el) => Object.assign((el as HTMLElement).style, { background: 'white' }));

/**
 * Opens the page and waits until the room is on the floor. What lies over the canvas is out of
 * sight, unless a test asks for it.
 */
export async function openFloor(page: Page, theme: 'day' | 'night' = 'day', names: 'Shown' | 'Hidden' = 'Hidden'): Promise<Locator> {
  await page.goto(`/#${FLOOR}`);
  await choose(page, 'Names', names);
  await choose(page, 'Theme', theme === 'day' ? 'Day' : 'Night');
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await page.waitForFunction(() => document.fonts.status === 'loaded');
  return stageOf(page);
}

/** Presses one of the page's buttons and waits until the floor shows what it asks for. */
export async function choose(page: Page, group: string, button: string): Promise<void> {
  await page.getByRole('group', { name: group }).getByRole('button', { name: button, exact: true }).click();
  await settled(page);
}

/** Waits until the canvas shows the room as it was last asked for, and the view is at rest. */
export async function settled(page: Page): Promise<void> {
  // The page learns of a change in the frame after it.
  await frames(page);
  const stage = stageOf(page);
  await expect(stage).toHaveAttribute('data-state', 'ready');
  await expect(stage).toHaveAttribute('data-pending', 'false');
  await expect(stage).toHaveAttribute('data-moving', 'false');
  await frames(page);
}

/**
 * Every so many ms all pulses and rack lights begin afresh together: then no ring is to be seen and
 * every light is full on.
 */
const ROUND = 11_200;
/** Such a moment. */
export const STILL = ROUND * Math.ceil(Date.UTC(2026, 0, 5, 9) / ROUND);
/** In "live" and "tap" Mia has been on her way for this long, in ms: she takes her first step. */
export const WALKED = 108;

/** An office whose clock stands still, so that it always looks the same. */
export class StillOffice {
  private now = STILL;

  private constructor(private readonly page: Page) {}

  /**
   * Stops the clock. Before the page is open: one that gets this clock later sees the times of its
   * frames run back.
   */
  static async of(page: Page): Promise<StillOffice> {
    const office = new StillOffice(page);
    await office.wait(0);
    return office;
  }

  /** Lets this many ms go by on the office's clock. */
  async wait(ms: number): Promise<void> {
    await this.page.clock.setFixedTime((this.now += ms));
  }

  /** Lets a round go by: whoever came in is there, and every pulse and light is where it began. */
  async rest(): Promise<void> {
    await this.wait(ROUND);
    await settled(this.page);
  }

  /** Shows a scene `walked` ms after its walks began, with all its signals at rest. */
  async show(scene: OfficeScene, selected: string, walked = WALKED): Promise<void> {
    await choose(this.page, 'Selected', capitalised(selected || 'nobody'));
    await choose(this.page, 'Scene', capitalised(scene));
    // Whoever is stuck has blinked by the time the walks begin again.
    await this.wait(ROUND - walked);
    await choose(this.page, 'Scene', capitalised(scene));
    await this.wait(walked);
    await settled(this.page);
  }
}

const capitalised = (word: string) => word[0].toUpperCase() + word.slice(1);
