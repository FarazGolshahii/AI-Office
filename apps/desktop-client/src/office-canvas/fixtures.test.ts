// @vitest-environment node
// The floors other tests stand on must be the ones the engine sends: every number of the TypeScript
// port is compared with crates/office-engine/src/floor.rs itself.

import { describe, expect, it } from 'vitest';
import { AGENT_STATE_TO_VISIBLE } from '../design/status';
import { agentActivity, agentsInOrder } from '../stores/selectors';
import { BASE_COLUMNS, BOARD_STATION, CEO_DESK, floorLayout, floorLayoutFor, OFFICE_SCENES, officeScene, ROWS, WINDOWS, WING_CAPACITY, WING_START_X, WING_WIDTH } from './fixtures';
import { floorModel } from './floorModel';
import { justHired } from './growth';
import { artboardParts, repoFile } from './testing';

/** The generator without its own unit tests. */
const [rust] = repoFile('crates/office-engine/src/floor.rs').split('#[cfg(test)]');
const CONSTANTS: Record<string, number> = { BASE_W: 18, 'f64::from(ROOM_H)': 13 };

function constant(name: string): string {
  const value = new RegExp(`const ${name}: [^=]+= ([^;]+);`).exec(rust)?.[1];
  if (!value) throw new Error(`floor.rs has no constant ${name}`);
  return value;
}
const numbers = (text: string) => [...text.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
const upper = (camel: string) => camel.replace(/(?<=[a-z])(?=[A-Z])/g, '_').toUpperCase();

/** \`Zone { … }\` and \`Hotspot { … }\` literals, with their fields as text. */
function literals(type: string): Record<string, string>[] {
  return [...rust.matchAll(new RegExp(`\\b${type} \\{([^}]*)\\}`, 'g'))]
    .map((m) => Object.fromEntries([...m[1].matchAll(/^\s*(\w+): (.+),$/gm)].map((f) => [f[1], f[2]])))
    .filter((f) => f.id?.endsWith('.into()'));
}
const text = (rustValue: string) => /^"(.*)"\.into\(\)$/.exec(rustValue)?.[1];

describe('the floor generator and its port', () => {
  it('share every constant', () => {
    expect(numbers(constant('WING_CAPACITY'))).toEqual([WING_CAPACITY]);
    expect(numbers(constant('BASE_W'))).toEqual([floorLayout(0).tiles_w]);
    expect(numbers(constant('ROOM_H'))).toEqual([floorLayout(0).tiles_h]);
    expect(numbers(constant('ROWS'))).toEqual(ROWS);
    expect(numbers(constant('BASE_COLUMNS'))).toEqual(BASE_COLUMNS);
    expect(numbers(constant('WING_START_X'))).toEqual([WING_START_X]);
    expect(numbers(constant('WING_WIDTH'))).toEqual([WING_WIDTH]);
    expect(numbers(constant('BOARD_STATION'))).toEqual([BOARD_STATION.x, BOARD_STATION.y]);
    expect(numbers(constant('CEO_DESK'))).toEqual([CEO_DESK.x, CEO_DESK.y]);
    expect([...rust.matchAll(/\((\d+\.\d+), (\d+\.\d+)\)/g)].map((m) => [Number(m[1]), Number(m[2])])).toEqual(WINDOWS);
  });

  it('place the same furniture, zones and hotspots', () => {
    const l = floorLayout(0);
    const call = /furniture\(\s*"([\w-]+)",\s*FurnitureKind::(\w+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*(true|false),?\s*\)/g;
    const furniture = [...rust.matchAll(call)].map((m) => ({ id: m[1], kind: upper(m[2]), x: Number(m[3]), y: Number(m[4]), w: Number(m[5]), h: Number(m[6]), blocks: m[7] === 'true' }));
    expect(furniture).toHaveLength(14);
    expect(l.furniture.slice(0, 14)).toEqual(furniture);

    const zones = literals('Zone').map((z) => ({
      id: text(z.id),
      kind: upper(z.kind.replace('ZoneKind::', '')),
      label: text(z.label),
      ...Object.fromEntries(['x', 'y', 'w', 'h'].map((k) => [k, CONSTANTS[z[k]] ?? Number(z[k])])),
    }));
    expect(zones).toHaveLength(5);
    expect(l.zones).toEqual(zones);

    const hotspots = literals('Hotspot').map((h) => ({ id: text(h.id), kind: upper(h.kind.replace('HotspotKind::', '')), label: text(h.label), x: Number(h.x), y: Number(h.y), route: text(h.route) }));
    expect(hotspots).toHaveLength(4);
    expect(l.hotspots.filter((h) => h.kind !== 'HIRE')).toEqual(hotspots);
  });

  it('pass the generator’s own unit tests', () => {
    const base = floorLayout(7);
    expect([base.tiles_w, base.tiles_h, base.wings]).toEqual([18, 13, 0]);
    expect(base.desk_slots.map((s) => s.id)).toEqual(['A1', 'A2', 'A3', 'A4', 'B1', 'B2', 'B3', 'B4', 'E1', 'E2']);
    const b2 = base.desk_slots.find((s) => s.id === 'B2');
    expect([b2?.x, b2?.y, b2?.seat.x, b2?.seat.y]).toEqual([6.0, 8.6, 7.0, 10.15]);
    expect(base.walkable).toHaveLength(18 * 13);
    const walkable = (x: number, y: number) => base.walkable[y * base.tiles_w + x] === 1;
    expect([walkable(3, 5), walkable(3, 7), walkable(1, 4)]).toEqual([false, true, true]);

    const grown = floorLayout(9);
    expect([grown.wings, grown.desk_slots.length, grown.tiles_w]).toEqual([1, 18, 30]);
    expect(floorLayout(17).wings).toBe(2);
    expect(floorLayout(25).tiles_w).toBe(54);
  });

  it('seat people as the engine does, and offer the free desks', () => {
    const full = Object.fromEntries(['A1', 'A2', 'A3', 'A4', 'B1', 'B2', 'B3', 'B4', 'E1', 'E2'].map((id, i) => [id, `a${i}`]));
    const l = floorLayoutFor(full);
    expect(l.desk_slots.filter((s) => s.agent_id)).toHaveLength(10);
    expect(l.wings).toBe(1);
    expect(l.hotspots.some((h) => h.id === 'hire-A1')).toBe(false);
    expect(l.hotspots.some((h) => h.id === 'hire-E3')).toBe(true);
    // Somebody in the second wing keeps it open, however few they are.
    expect(floorLayoutFor({ A1: 'a', E11: 'b' }).wings).toBe(2);
  });
});

describe('the scenes', () => {
  it('have the golden project’s team, as the engine’s templates dress it', () => {
    const { team } = JSON.parse(repoFile('crates/office-testkit/fixtures/saas_mvp/scenario.json')) as { team: Record<'id' | 'name' | 'title' | 'role' | 'tint' | 'desk', string>[] };
    const golden = team.map(({ id, name, title, role, tint, desk }) => {
      const sprite = /"sprite_id": "(\w+)"/.exec(repoFile(`crates/office-engine/templates/roles/${role}.json`))?.[1];
      return { id, name, title, role, avatar_tint: tint, desk_slot: desk, avatar_sprite: sprite };
    });
    expect(Object.values(officeScene('live').agents)).toMatchObject(golden);
    expect(golden).toHaveLength(9);
  });

  it.each(OFFICE_SCENES)('are the artboard’s: who is there and in which state, papers, cards and builds in “%s”', (scene) => {
    const drawn = artboardParts(scene, 'day');
    const office = officeScene(scene);
    expect(Object.fromEntries(Object.values(office.agents).map((a) => [a.id, AGENT_STATE_TO_VISIBLE[a.state]]))).toEqual(drawn.st);
    const { board, desks } = floorModel(office, { mode: 'day', perspective: 'iso', selectedId: null, reducedMotion: false });
    expect(Object.values(board)).toEqual(drawn.BOARD);
    const papers = desks.flatMap(({ id, papers }) => (papers ? [[office.layout.desk_slots.find((s) => s.id === id)?.agent_id, papers]] : []));
    expect(Object.fromEntries(papers)).toEqual(drawn.queue);
    expect([office.sandbox.runners_busy, office.walks.length]).toEqual(scene === 'live' || scene === 'tap' ? [1, 1] : [0, 0]);
  });

  it('say over people’s heads what the engine says there', () => {
    const engine = ['commands', 'ops', 'routing', 'worker'].map((file) => repoFile(`crates/office-engine/src/${file}.rs`)).join('');
    const golden = repoFile('crates/office-testkit/fixtures/saas_mvp/scenario.json');
    const bubbles = new Set(OFFICE_SCENES.flatMap((scene) => Object.values(officeScene(scene).agents).map((a) => a.status_bubble)));
    // Without the task and the colleague, which the engine fills in.
    const wordings = [...bubbles].map((text) => text?.replace(/TSK-\d+/, '{}').replace('→ Ravi', '→ {}'));
    expect(wordings.sort()).toEqual([
      ...['Benched', 'Bug report · {} → {}', 'Paused for you', 'Paused · budget cap', 'Waiting on {}', 'Watching the board', 'Working on {}', 'Working on {}', '{} needs you'],
      undefined,
    ]);
    // These two are only in the golden project’s script.
    const scripted = ['Waiting on {}', 'Watching the board'];
    for (const words of wordings) {
      if (!words) continue;
      const source = scripted.includes(words) ? golden : engine;
      expect(source).toContain(`"${scripted.includes(words) ? words.replace('{}', 'TSK-108') : words}"`);
    }
  });

  it('have a team that has been there for a moment: only who was just hired is new, and nobody has been idle for minutes', () => {
    const now = Date.UTC(2026, 0, 5, 9);
    const office = officeScene('kickoff', 9, now, [now - 100]);
    const people = Object.values(office.agents);
    expect(people.filter((a) => justHired(a.created_at, now)).map((a) => a.name)).toEqual(['Ben']);
    expect([...new Set(people.map((a) => agentActivity(office, a, now)))]).toEqual(['Free', 'Watching 0 tasks']);
  });

  it('fill as many desks as they are asked to, all with different people', () => {
    for (const desks of [8, 16, 24, 32]) {
      const { agents, layout } = officeScene('live', desks);
      const people = agentsInOrder(officeScene('live', desks));
      expect(new Set(people.map((a) => a.name)).size).toBe(desks + 1);
      expect(layout.desk_slots.filter((s) => s.agent_id && agents[s.agent_id].desk_slot === s.id)).toHaveLength(desks);
      expect(layout.wings).toBe((desks - 8) / 8);
      expect(new Set(people.map((a) => AGENT_STATE_TO_VISIBLE[a.state])).size).toBe(5);
    }
  });
});
