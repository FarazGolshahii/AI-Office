// @vitest-environment node
// Layering of the office canvas (ARCHITECTURE, "Core rules for office-canvas/"): the engine never
// depends on SolidJS, and the maths, movement and view models run without a browser at all.

import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const DIR = fileURLToPath(new URL('./', import.meta.url));
const files = readdirSync(DIR, { recursive: true, encoding: 'utf8' })
  .map((f) => f.split(sep).join('/'))
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !/^(?:.*\/)?testing\.ts$/.test(f));

/** Files that touch neither the DOM nor PixiJS. */
const PURE = [
  'camera.ts',
  'easing.ts',
  'fixtures.ts',
  'floorModel.ts',
  'frameGate.ts',
  'hitTest.ts',
  'palette.ts',
  'pathfinding/astar.ts',
  'pathfinding/grid.ts',
  'pathfinding/reservations.ts',
  'pathfinding/walker.ts',
  'projection.ts',
  'scene/depthSort.ts',
  'scene/pagePlan.ts',
  'signals.ts',
];

const read = (file: string) => readFileSync(join(DIR, file), 'utf8');
const imports = (source: string) => [...source.matchAll(/^(?:import|export)\b[^;]*?from\s+['"]([^'"]+)['"]|^import\s+['"]([^'"]+)['"]/gm)].map((m) => m[1] ?? m[2]);
/** The source without comments and strings, which may well talk about the DOM. */
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '').replace(/'[^'\n]*'|"[^"\n]*"|`[^`]*`/g, "''");

describe('office-canvas layering', () => {
  it.each(files)('%s does not depend on SolidJS', (file) => {
    expect(imports(read(file)).filter((from) => /^(solid-js|@solidjs)/.test(from))).toEqual([]);
  });

  it.each(files)('%s never imports test-only helpers', (file) => {
    expect(imports(read(file)).filter((from) => /(?:^|\/)testing(?:\.ts)?$/.test(from))).toEqual([]);
  });

  // Plan P3.9: "One shared scheduler drives all animations (zero scattered `setInterval` or multiple
  // `requestAnimationFrame` loops)." The one loop is PixiJS's, and the one timer is the signals'.
  it('has one loop and one timer, and the floor asks for its frames in one place', () => {
    const users = (words: RegExp) => files.filter((file) => words.test(code(read(file))));
    expect(users(/\b(setInterval|requestAnimationFrame|requestIdleCallback)\b/)).toEqual([]);
    expect(users(/\bsetTimeout\b/)).toEqual(['signalTicker.ts']);
    expect(users(/\bticker\.(start|add)\(/)).toEqual(['renderer.ts']);
    expect(code(read('floor.ts')).match(/\.requestRender\(/g)).toHaveLength(1);
  });

  it.each(PURE)('%s runs without a browser, a clock or PixiJS', (file) => {
    const source = read(file);
    expect(imports(source).filter((from) => !from.startsWith('.') || from.endsWith('.css') || from.endsWith('.tsx'))).toEqual([]);
    expect(code(source).match(/\b(document|window|navigator|HTML\w*Element|requestAnimationFrame|setTimeout|setInterval|Date|performance)\b|\bMath\.random\b/g)).toBeNull();
  });
});
