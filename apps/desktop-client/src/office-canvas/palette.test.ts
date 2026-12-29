// @vitest-environment node
// The floor's colours (plan P3.5): every value against Office-Iso itself, on the canvas and over it,
// and people: their shirts are the ones of the Phase 2 floor, their skin and hair those of the role
// templates.

import { describe, expect, it } from 'vitest';
import { VISIBLE_STATES } from '../design/status';
import { tintInk } from '../stores/selectors';
import {
  avatarAppearance,
  DAY_PALETTE,
  getFloorPalette,
  getPlanPalette,
  getStateColors,
  NIGHT_PALETTE,
  opaqueOn,
  parseColor,
  shirtColour,
  shirtShades,
  spriteAppearance,
  STATE_COLORS,
  type PlanPalette,
} from './palette';
import { artboardTables, contrast, floorArtboard, random, repoFile } from './testing';

/** The artboard's colours for its HTML labels, which are not painted on the canvas. */
const LABELS = ['tagBg', 'tagBd', 'tagFg', 'tagSh', 'selBg', 'chipBg', 'chipBd', 'chipFg', 'ink'];

describe('floor palettes', () => {
  it.each(['day', 'night'] as const)('has every %s colour of Office-Iso, verbatim, and no other', (mode) => {
    const drawn = Object.entries(artboardTables(mode).C).filter(([name]) => !LABELS.includes(name));
    expect(drawn.length).toBeGreaterThan(60);
    expect(getFloorPalette(mode)).toEqual(Object.fromEntries(drawn));
  });

  it.each(['day', 'night'] as const)('has the ring and screen colour of every state by %s', (mode) => {
    const drawn = Object.entries(artboardTables(mode).ST).map(([state, { ring, scr }]) => [state, { ring, scr }]);
    expect(getStateColors(mode)).toEqual(Object.fromEntries(drawn));
    expect(Object.keys(getStateColors(mode))).toEqual(VISIBLE_STATES);
  });

  it('picks the palette of the mode', () => {
    expect(getFloorPalette('day')).toBe(DAY_PALETTE);
    expect(getFloorPalette('night')).toBe(NIGHT_PALETTE);
    expect(getStateColors('day')).toBe(STATE_COLORS);
    expect(getStateColors('night').paused.scr).not.toBe(STATE_COLORS.paused.scr);
  });
});

// ADR-0021: "By night the floor uses the darker colours of the artboard in design/Office-Iso.dc.html.
// The status colours stay the same."
describe('what lies over the floor', () => {
  const [tokens, room, plan] = ['design/tokens', 'office-canvas/office-canvas', 'office-canvas/plan-view'].map((file) => repoFile(`apps/desktop-client/src/${file}.css`));
  /** The custom properties in a rule of a style sheet. */
  const properties = (css: string, selector: string): Record<string, string> => {
    const at = css.indexOf(`\n${selector} {\n`);
    if (at < 0) throw new Error(`there is no rule for ${selector}`);
    return Object.fromEntries([...css.slice(at, css.indexOf('\n}', at)).matchAll(/\n {2}--([\w-]+): ([^;]+);/g)].map(([, name, value]) => [name, value]));
  };
  /** What they are by day and at night, as the cascade has it. */
  const sheets: [css: string, by: Record<'day' | 'night', string>][] = [
    [tokens, { day: ":root[data-theme='day']", night: ":root[data-theme='night']" }],
    [room, { day: '.floor-overlay', night: ":root[data-theme='night'] .floor-overlay" }],
    [plan, { day: ".floor-overlay[data-view='plan']", night: ":root[data-theme='night'] .floor-overlay[data-view='plan']" }],
  ];
  const over = (mode: 'day' | 'night') =>
    Object.assign({}, ...sheets.flatMap(([css, by]) => (mode === 'day' ? [properties(css, by.day)] : [properties(css, by.day), properties(css, by.night)]))) as Record<string, string>;

  it.each(['day', 'night'] as const)('has the colours of the states that the canvas has by %s, with glyphs one can see on them', (mode) => {
    const css = over(mode);
    const rings = getStateColors(mode);
    expect(VISIBLE_STATES.map((state) => css[state])).toEqual(VISIBLE_STATES.map((state) => rings[state].ring.toLowerCase()));
    // WCAG 1.4.11 for what is no text.
    for (const state of VISIBLE_STATES) expect(contrast(css[`${state}-glyph`], css[state]), state).toBeGreaterThanOrEqual(3);
  });

  // WCAG 1.4.3.
  it.each(['day', 'night'] as const)('fades whoever is paused, and one can still read their letter by %s', (mode) => {
    const tints = [...tokens.matchAll(/--tint-\w+: (#\w{6})/g)].map(([, tint]) => tint);
    expect(tints).toHaveLength(9);
    const veil = over(mode)['floor-fade'];
    const ground = veil.replace(/[\d.]+\)$/, '1)');
    for (const tint of tints) {
      const faded = opaqueOn(veil, tint);
      expect(contrast(tintInk(tint), faded), tint).toBeGreaterThanOrEqual(4.5);
      expect(contrast(faded, ground), tint).toBeLessThan(contrast(tint, ground));
    }
  });
});

// What each of them colours is in `scene/planRoom.test.ts`.
describe('the plan’s palettes', () => {
  const [day, night] = [getPlanPalette('day'), getPlanPalette('night')];
  const coloursOf = ({ columns, ...rest }: Partial<PlanPalette>) => [...Object.values(rest).flat(), ...(columns ?? []).flat()];

  it('have every colour by day from the Floor artboard, verbatim', () => {
    const { html, cols, stateOf } = floorArtboard('live');
    const { columns, ...rest } = day;
    expect(coloursOf(rest).filter((css) => ![html, stateOf('theo').screen].some((drawing) => drawing.includes(css)))).toEqual([]);
    expect(columns).toEqual(cols.map(({ head, bg, bd }) => [head, bg, bd]));
  });

  it('have every colour at night from Office-Iso', () => {
    const { columns, boardEdge, ...rest } = night;
    const drawn = [...Object.values(NIGHT_PALETTE).flat(), getStateColors('night').paused.scr];
    expect(coloursOf(rest).filter((css) => !drawn.includes(css))).toEqual([]);
    // The drawing has no edges around the board's zone and around cards.
    expect(parseColor(boardEdge).alpha).toBe(parseColor(day.boardEdge).alpha);
    expect(columns.map(([head, card]) => [head, card])).toEqual(day.columns.map(([head], i) => [head, NIGHT_PALETTE.cards[i]]));
    expect(columns.map(([head, card, edge], i) => (i < 2 ? edge === NIGHT_PALETTE.boardF : edge.toLowerCase() === opaqueOn(head, card, 0.45)))).toEqual(columns.map(() => true));
  });
});

describe('opaqueOn', () => {
  it('gives the colour a translucent one has on its ground', () => {
    expect(opaqueOn('rgba(0,0,0,0.5)', '#FFFFFF')).toBe('#808080');
    expect(opaqueOn('rgba(255,0,0,0.25)', '#0000FF')).toBe('#4000bf');
    expect(opaqueOn('#123456', '#FFFFFF')).toBe('#123456');
    expect(opaqueOn('rgba(9,9,9,0)', '#0A0B0C')).toBe('#0a0b0c');
  });

  it('and the one it has where it is not all there', () => {
    expect(opaqueOn('#000000', '#FFFFFF', 0.5)).toBe('#808080');
    expect(opaqueOn('rgba(255,0,0,0.5)', '#0000FF', 0.5)).toBe('#4000bf');
    expect([opaqueOn('#123456', '#FFFFFF', 1), opaqueOn('#123456', '#0A0B0C', 0)]).toEqual(['#123456', '#0a0b0c']);
  });
});

describe('parseColor', () => {
  it('reads #RGB, #RRGGBB, rgb() and rgba()', () => {
    expect(parseColor('#2F55D4')).toEqual({ hex: 0x2f55d4, alpha: 1 });
    expect(parseColor('#fff')).toEqual({ hex: 0xffffff, alpha: 1 });
    expect(parseColor('#1aF')).toEqual({ hex: 0x11aaff, alpha: 1 });
    expect(parseColor('rgba(23,24,28,0.035)')).toEqual({ hex: 0x17181c, alpha: 0.035 });
    expect(parseColor('  rgba( 255 , 0 , 128 , .5 ) ')).toEqual({ hex: 0xff0080, alpha: 0.5 });
    expect(parseColor('rgba(0,0,0,0)')).toEqual({ hex: 0, alpha: 0 });
    expect(parseColor('rgb(1, 2, 3)')).toEqual({ hex: 0x010203, alpha: 1 });
  });

  it('refuses what it cannot read instead of drawing a wrong colour', () => {
    for (const bad of ['', 'red', '#12345', '#1234567', '#ggg', 'rgba(1,2,3', 'rgba(256,0,0,1)', 'rgba(1,2,3,1.5)', 'rgba(1,2)', 'rgba(-1,2,3,1)', 'var(--idle)', '#fff;']) {
      expect(() => parseColor(bad), bad).toThrow('is not a colour the floor can draw');
    }
  });

  it('reads every colour of both palettes and every state', () => {
    for (const mode of ['day', 'night'] as const) {
      const states = Object.values(getStateColors(mode)).flatMap((c) => [c.ring, c.scr]);
      for (const value of [...Object.values(getFloorPalette(mode)).flat(), ...states]) {
        if (typeof value === 'number') continue;
        const { hex, alpha } = parseColor(value);
        expect(Number.isInteger(hex) && hex >= 0 && hex <= 0xffffff, value).toBe(true);
        expect(alpha > 0 && alpha <= 1, value).toBe(true);
      }
    }
  });
});

describe('people', () => {
  // Recorded from the Phase 2 floor: nobody changes their shirt with the canvas.
  it('wear the shirts they wore on the Phase 2 floor', () => {
    const shirts = [
      ['#D8EEF1', '#5ecad9'],
      ['#26304D', '#1d357c'],
      ['#DDE7FB', '#628ada'],
      ['#E3EAD6', '#abd859'],
      ['#E6E0FA', '#7e62da'],
      ['#E9E4D8', '#d8b359'],
      ['#F6DADF', '#da6177'],
      ['#F6E4CF', '#d99f5b'],
      ['#FADFEA', '#da6293'],
      ['#000000', '#5a3f3f'],
      ['#808080', '#674747'],
      ['#FFFFFF', '#b08d8d'],
      [' d8eef1 ', '#5ecad9'],
      // A tint that is not a colour gets Nora's blue.
      ['', '#6F8FE6'],
      ['#fff', '#6F8FE6'],
      ['teal', '#6F8FE6'],
    ];
    for (const [tint, shirt] of shirts) expect(shirtColour(tint), tint).toBe(shirt);
  });

  // This is for whoever has a sprite that no role template has.
  it('get the skin, hair and hair style that went with their name on the Phase 2 floor', () => {
    const looks = [
      ['Mia', 'char_long_06', '#F2C9A9', '#191313', 'bun'],
      ['Nora', 'char_long_01', '#7A4B2E', '#6B4226', 'long'],
      ['Kai', 'char_short_04', '#F2C9A9', '#1E1916', 'short'],
      ['Sam', 'char_short_00', '#C48A62', '#6B4226', 'short'],
      ['', '', '#7A4B2E', '#2B2118', 'long'],
      ['نرگس', 'char_long_01', '#F4CFB4', '#191313', 'short'],
      ['A very long name that overflows thirty-two bits', 'x', '#F0C5A3', '#2B2118', 'bun'],
    ];
    for (const [name, sprite, skin, hair, style] of looks) expect(avatarAppearance(name, sprite), name).toEqual({ skin, hair, style });
  });

  // Plan P3.4: "skin, hair and style from a small sprite catalogue".
  it('look as the role templates have their sprites, which is how Office-Iso draws them', () => {
    const roles = ['ARCHITECT', 'BACKEND_DEV', 'DEVOPS', 'FRONTEND_DEV', 'PERF_OPTIMIZER', 'PM_ANALYST', 'QA_TESTER', 'SCRUM_MASTER', 'SECURITY_AUDITOR', 'TECH_WRITER', 'UI_DESIGNER'];
    const drawn = new Map(Object.values(artboardTables('day').PPL).map(({ name, skin, hair, style }) => [name, { skin, hair, style }]));
    let seen = 0;
    for (const role of roles) {
      const { name, avatar_config } = JSON.parse(repoFile(`crates/office-engine/templates/roles/${role}.json`)).blueprint;
      const { skin, hair, style } = avatar_config.look;
      // Whatever they are called: it is their sprite's.
      for (const called of [name, 'Somebody else']) expect([role, spriteAppearance(called, avatar_config.sprite_id)]).toEqual([role, { skin, hair, style }]);
      if (!drawn.has(name)) continue;
      expect(drawn.get(name)).toEqual({ skin, hair, style });
      seen++;
    }
    expect(seen).toBe(9);
  });

  it('look like themselves with a sprite that the catalogue does not have', () => {
    for (const sprite of ['char_short_01', '', 'constructor', '__proto__']) {
      for (const name of ['Kai', 'Mia']) expect(spriteAppearance(name, sprite)).toEqual(avatarAppearance(name, sprite));
    }
  });

  it('always get colours that can be drawn', () => {
    const rnd = random(5);
    const wrong: string[] = [];
    for (let i = 0; i < 5000; i++) {
      const tint = `#${Math.floor(rnd() * 0x1000000).toString(16).padStart(6, '0')}`;
      const shirt = shirtColour(tint);
      const { skin, hair, style } = avatarAppearance(String.fromCharCode(...Array.from({ length: 12 }, () => 32 + Math.floor(rnd() * 60_000))), tint);
      for (const colour of [shirt, ...Object.values(shirtShades(shirt)), skin, hair]) if (!/^#[0-9a-f]{6}$/i.test(colour)) wrong.push(colour);
      if (!['long', 'short', 'bun'].includes(style)) wrong.push(style);
    }
    expect(wrong).toEqual([]);
  });

  it('get the shoulders and arms the artboard gives its nine people', () => {
    const channels = (css: string) => [16, 8, 0].map((shift) => (parseColor(css).hex >> shift) & 255);
    const people = Object.values(artboardTables('day').PPL);
    expect(people).toHaveLength(9);
    for (const p of people) {
      const { hi, lo } = shirtShades(p.shirt);
      for (const [ours, drawn] of [[hi, p.hi], [lo, p.lo]]) {
        const drawnChannels = channels(drawn);
        // At most 12 of 255 levels away on any channel.
        channels(ours).forEach((v, i) => expect(Math.abs(v - drawnChannels[i]), `${p.name} ${drawn}`).toBeLessThanOrEqual(12));
      }
    }
  });
});
