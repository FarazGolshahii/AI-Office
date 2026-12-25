// @vitest-environment jsdom
// The code view as the page around it sees it (TC-UI-01): what it does in which task while a file
// streams in. How it follows the stream is in `codeStream.test.ts`.

import { EditorView } from '@codemirror/view';
import { render } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { frameClaimed } from '../../lib/frames';
import { STREAM_STEP_LINES, type StreamSource } from './codeStream';
import { CodeView } from './CodeView';

// jsdom lays nothing out, and has no way to ask where a piece of text is.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

const lines = (count: number) => Array.from({ length: count }, (_, i) => `const row${i} = ${i};`);
const stream = (count: number): StreamSource => ({ epoch: 1, first: 0, lines: lines(count), partial: '' });

describe('CodeView', () => {
  /** Frames come when a test says so. In between there is time for tasks. */
  let frames: FrameRequestCallback[] = [];
  let layout: MockInstance<() => number>;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
    vi.stubGlobal('requestAnimationFrame', (turn: FrameRequestCallback) => frames.push(turn));
    layout = vi.spyOn(Element.prototype, 'scrollHeight', 'get');
  });
  afterEach(() => {
    frames = [];
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Shows a stream of three lines and gives what a test can do with it. */
  function show() {
    const [source, setSource] = createSignal(stream(3));
    const { container } = render(() => <CodeView stream={source()} path="rows.ts" follow wrap={false} />);
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>('.cm-editor')!)!;
    const frame = () => {
      vi.advanceTimersByTime(16);
      for (const turn of frames.splice(0)) turn(performance.now());
    };
    frame();
    /** The next task, and what the page is like after it. */
    const task = () => {
      layout.mockClear();
      vi.advanceTimersToNextTimer();
      return { lines: view.state.doc.lines, claimed: frameClaimed(performance.now()), laidOut: layout.mock.calls.length > 0 };
    };
    return { setSource, frame, task };
  }

  it('parses new lines, shows them and has them laid out in a task each, and claims the frame they come with', () => {
    const { setSource, frame, task } = show();
    setSource(stream(5));
    expect(task()).toEqual({ lines: 3, claimed: false, laidOut: false });
    expect(task()).toEqual({ lines: 5, claimed: true, laidOut: false });
    expect(task()).toEqual({ lines: 5, claimed: true, laidOut: true });
    expect(vi.getTimerCount()).toBe(0);
    frame();
    expect(frameClaimed(performance.now())).toBe(true);
    frame();
    expect(frameClaimed(performance.now())).toBe(false);
    // The same lines again: nothing to show.
    setSource({ ...stream(5) });
    while (vi.getTimerCount() > 0) expect(task()).toEqual({ lines: 5, claimed: false, laidOut: false });
  });

  it('takes a long run of new lines four steps at a time, and has each four laid out before it goes on', () => {
    const { setSource, task } = show();
    setSource(stream(3 + 10 * STREAM_STEP_LINES));
    const done: ReturnType<typeof task>[] = [];
    while (vi.getTimerCount() > 0) done.push(task());
    expect(done.map((after) => after.lines)).toEqual([3, 3, 3, 3, 163, 163, 163, 163, 163, 163, 323, 323, 323, 323, 403, 403]);
    expect(done.flatMap((after, i) => (after.laidOut ? [i] : []))).toEqual([5, 11, 15]);
  });

  it('goes on with what comes before the last lines were laid out', () => {
    const { setSource, task } = show();
    setSource(stream(5));
    task();
    task();
    setSource(stream(9));
    expect(task()).toMatchObject({ lines: 5, laidOut: true });
    expect(task()).toMatchObject({ lines: 5, laidOut: false });
    expect(task()).toMatchObject({ lines: 9, laidOut: false });
    expect(task()).toMatchObject({ lines: 9, laidOut: true });
    expect(vi.getTimerCount()).toBe(0);
  });
});
