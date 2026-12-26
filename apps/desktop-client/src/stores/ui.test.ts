// How the office floor is shown (plan P3.11; issue #12: "a subtle Iso / Plan view toggle in the floor
// HUD (persisted in UI preferences)").

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'office.floor-view';

/** What the browser keeps between two visits. */
let kept: Map<string, string>;

beforeEach(() => {
  kept = new Map();
  vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value) });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** The app is opened: the module is read afresh. */
async function open() {
  vi.resetModules();
  return import('./ui');
}

describe('the view of the floor', () => {
  it('is the room until somebody asks for the plan, and that again the next time', async () => {
    const first = await open();
    expect([first.floorView(), kept.size]).toEqual(['iso', 0]);
    first.setFloorView('plan');
    expect(first.floorView()).toBe('plan');
    const second = await open();
    expect(second.floorView()).toBe('plan');
    second.setFloorView('iso');
    expect((await open()).floorView()).toBe('iso');
  });

  it('is the room if what was kept is no view', async () => {
    for (const value of ['', 'night', 'PLAN', '{}']) {
      kept.set(KEY, value);
      expect([value, (await open()).floorView()]).toEqual([value, 'iso']);
    }
  });

  it('can still be changed where nothing may be kept', async () => {
    const blocked = () => {
      throw new Error('storage is blocked');
    };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
    const { floorView, setFloorView } = await open();
    expect(floorView()).toBe('iso');
    setFloorView('plan');
    expect(floorView()).toBe('plan');
  });

  it('is no matter of the theme, and the other way round', async () => {
    const { floorView, setFloorView, themeChoice, setThemeChoice } = await open();
    setFloorView('plan');
    expect(themeChoice()).toBe('system');
    setThemeChoice('night');
    expect([floorView(), themeChoice(), kept.get(KEY)]).toEqual(['plan', 'night', 'plan']);
  });
});
