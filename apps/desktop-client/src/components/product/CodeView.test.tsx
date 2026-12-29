// @vitest-environment jsdom
// The code view as the page around it sees it (TC-UI-01): what it does in which task while a file
// streams in. How it follows the stream is in `codeStream.test.ts`.

import { syntaxTreeAvailable } from '@codemirror/language';
import type { Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { render } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { frameClaimed } from '../../lib/frames';
import { STREAM_STEP_LINES, type StreamSource } from './codeStream';
import { CodeView } from './CodeView';

// jsdom lays nothing out, and has no way to ask where a piece of text is.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

/** Vitest shows two editor states that differ line by line, which takes minutes. */
const same = (a: unknown, b: unknown) => expect(Object.is(a, b), 'the same object').toBe(true);

/** Where the editor was told to go: a place in the text, or -1 for one that an effect names. */
const scrolls = (dispatch: MockInstance<EditorView['dispatch']>): number[] =>
  dispatch.mock.calls.flatMap(([specs]) => (Array.isArray(specs) ? (specs as Transaction[]) : [specs as Transaction])).flatMap((tr) => [
    ...(tr.scrollIntoView ? [tr.state.selection.main.head] : []),
    ...tr.effects.map(() => -1),
  ]);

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

  /** Shows a stream of `count` lines and gives what a test can do with it. */
  function show(count = 3, file = 'rows.ts') {
    const [source, setSource] = createSignal(stream(count));
    // Like the inspector, which works the path out again with every patch.
    const path = () => (source(), file);
    const { container } = render(() => <CodeView stream={source()} path={path()} follow wrap={false} />);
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
    /** Runs every task there is and gives how many lines the view had after each. */
    const tasks = () => {
      const counts: number[] = [];
      while (vi.getTimerCount() > 0) {
        if (counts.length > 5000) throw new Error('there is no end of tasks');
        counts.push(task().lines);
      }
      return counts;
    };
    return { view, setSource, frame, task, tasks };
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
    const { setSource, task, tasks } = show();
    // The first two updates are short: what parses and draws the lines has never run before.
    setSource(stream(33));
    expect(tasks()).toEqual([3, 13, 13, 13, 33, 33]);
    setSource(stream(33 + 10 * STREAM_STEP_LINES));
    const done: ReturnType<typeof task>[] = [];
    while (vi.getTimerCount() > 0) done.push(task());
    expect(done.map((after) => after.lines)).toEqual([33, 33, 33, 33, 193, 193, 193, 193, 193, 193, 353, 353, 353, 353, 433, 433]);
    expect(done.flatMap((after, i) => (after.laidOut ? [i] : []))).toEqual([5, 11, 15]);
  });

  it('parses what it holds before it takes new lines', () => {
    const { view, setSource, task } = show(1000);
    const parsed = () => syntaxTreeAvailable(view.state, view.state.doc.length);
    expect(parsed()).toBe(false);
    setSource(stream(1005));
    expect(task().lines).toBe(1000);
    expect(parsed()).toBe(true);
    expect(task().lines).toBe(1000);
    expect(task().lines).toBe(1005);
  });

  it.each(['a.tsx', 'a.js', 'a.css', 'a.html', 'a.json', 'a.md', 'a.py', 'a.rs', 'a.txt'])('comes to the end of a long %s and goes on with the new lines', (file) => {
    // Parsing looks at the clock to see when a task has taken long enough.
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const { setSource, tasks } = show(1000, file);
    setSource(stream(1005));
    expect(tasks().pop()).toBe(1005);
  });

  it('goes to another file at once, whatever is left to parse of this one', () => {
    const { setSource, task } = show(1000);
    setSource({ ...stream(5), epoch: 2 });
    expect(task().lines).toBe(1000);
    expect(task().lines).toBe(5);
  });

  // A file with a line break in it and nothing else, as `.gitkeep`, and the next one, not yet begun.
  it.each(['at the end', 'further up'])('goes to a file without any text from one without any, for a reader %s', (place) => {
    const { view, setSource, tasks } = show(0);
    if (place === 'further up') {
      layout.mockReturnValue(5000);
      view.scrollDOM.dispatchEvent(new Event('wheel'));
      view.scrollDOM.dispatchEvent(new Event('scroll'));
    }
    setSource({ epoch: 2, first: 0, lines: [''], partial: '' });
    tasks();
    setSource({ epoch: 3, first: 0, lines: [], partial: '' });
    tasks();
    setSource({ epoch: 3, first: 0, lines: lines(2), partial: '' });
    expect(tasks().pop()).toBe(2);
  });

  it('leaves the editor alone when a patch brings nothing new', () => {
    const { view, setSource, tasks } = show();
    const { state } = view;
    setSource({ ...stream(3) });
    tasks();
    same(view.state, state);
  });

  it('numbers the lines as in the file, though the first ones have left the buffer', () => {
    const { view, setSource, tasks } = show(5);
    setSource({ epoch: 1, first: 2, lines: lines(9).slice(2), partial: '' });
    tasks();
    // The first element is there for its width only.
    const numbers = [...view.dom.querySelectorAll('.cm-lineNumbers .cm-gutterElement')].slice(1);
    expect(numbers.map((number) => number.textContent)).toEqual(['3', '4', '5', '6', '7', '8', '9']);
  });

  it('goes to the newest line without touching what the reader selected', () => {
    const { view, setSource, tasks } = show(5);
    const dispatch = vi.spyOn(view, 'dispatch');
    const all = view.state.doc.length;
    view.dispatch({ selection: { anchor: 6, head: all } });
    dispatch.mockClear();
    setSource(stream(9));
    tasks();
    expect(scrolls(dispatch)).toEqual([view.state.doc.line(9).from]);
    expect(view.state.selection.main).toMatchObject({ anchor: 6, head: all });
  });

  it('shows new lines without moving once the reader has scrolled up, even those it parsed before', () => {
    const { view, setSource, task, tasks } = show(33);
    // Two short updates, so that the steps are whole ones.
    setSource(stream(63));
    tasks();
    const dispatch = vi.spyOn(view, 'dispatch');
    setSource(stream(63 + 3 * STREAM_STEP_LINES));
    task();
    task();
    // The reader turns the wheel while the editor is at it.
    layout.mockReturnValue(5000);
    view.scrollDOM.dispatchEvent(new Event('wheel'));
    view.scrollDOM.dispatchEvent(new Event('scroll'));
    const counts = tasks();
    expect(counts[counts.length - 1]).toBe(63 + 3 * STREAM_STEP_LINES);
    expect(scrolls(dispatch)).toEqual([]);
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
