// @vitest-environment node
// How the floor learns that the graphics have lost something (plan P3.3). That it is made up for is
// checked in `staticScene.test.ts`, and with a real loss in e2e/ds/floor-canvas.spec.ts.

import type { Renderer } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { Outcome } from './outcome';
import { RecordingRenderer } from './testing';

function drawn(prepare: (gl: RecordingRenderer['gl']) => void = () => {}) {
  const { gl, pixi } = new RecordingRenderer();
  prepare(gl);
  return { gl, pixi, outcome: new Outcome(pixi) };
}

describe('what became of a drawing', () => {
  it('is good when nothing went wrong', () => {
    const { gl, outcome } = drawn();
    // The graphics hear of the mark at once, not when something is drawn next.
    expect(gl.calls).toEqual(['fenceSync true 0', 'flush']);
    expect(outcome.ask()).toBe(true);
    expect(gl.calls.slice(2)).toEqual(['clientWaitSync 0 0', 'deleteSync', 'getError']);
  });

  it('is open until the graphics are through', () => {
    const { gl, outcome } = drawn((it) => (it.late = 3));
    gl.errors = [gl.INVALID_OPERATION];
    // To ask for an error would mean to wait: GL answers when it has got that far.
    expect([outcome.ask(), outcome.ask(), outcome.ask()]).toEqual([undefined, undefined, undefined]);
    expect(gl.calls.slice(2)).toEqual(['clientWaitSync 0 0', 'clientWaitSync 0 0', 'clientWaitSync 0 0']);
    expect(outcome.ask()).toBe(false);
  });

  // Without a graphics card they may put the canvas off for as long as anything on the page moves.
  it.each([
    [[], true],
    [[1282], false],
  ])('is asked for in the tenth frame, however long the graphics take: errors %j', (errors, well) => {
    const { gl, outcome } = drawn((it) => Object.assign(it, { late: Infinity, errors }));
    expect(Array.from({ length: 9 }, () => outcome.ask())).toEqual(Array.from({ length: 9 }, () => undefined));
    expect(gl.calls).not.toContain('getError');
    expect(outcome.ask()).toBe(well);
    expect(gl.calls.filter((c) => c === 'deleteSync')).toHaveLength(1);
  });

  it('is bad after any error, and what comes later starts with a clean slate', () => {
    const { gl, pixi, outcome } = drawn();
    gl.errors = [gl.INVALID_OPERATION, gl.OUT_OF_MEMORY];
    expect([outcome.ask(), gl.errors]).toEqual([false, []]);
    expect(new Outcome(pixi).ask()).toBe(true);
  });

  it('is bad when the graphics context is gone', () => {
    const { gl, outcome } = drawn((it) => (it.lost = true));
    expect(outcome.ask()).toBe(false);
    expect(gl.calls).toEqual(['fenceSync true 0', 'flush']);
  });

  it.each<[string, Partial<Record<keyof RecordingRenderer, unknown>>]>([
    ['PixiJS draws with WebGPU', { render: () => {} }],
    ['there is only the first WebGL', { render: () => {}, gl: {}, context: { webGLVersion: 1 } }],
  ])('is good when %s: nothing is copied then', (_, renderer) => {
    expect(new Outcome(renderer as unknown as Renderer).ask()).toBe(true);
  });
});
