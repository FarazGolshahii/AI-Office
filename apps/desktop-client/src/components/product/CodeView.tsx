// Read-only code view on CodeMirror 6 (plan P2.9): the inspector's streaming file, gate
// deliverables and turn diffs. A streaming file is followed in small edits (codeStream.ts): new
// lines are appended and the lines that left the 5,000-line buffer are dropped from the top, so
// the syntax tree is reused, and a long run of new lines is taken a few dozen at a time, each
// in a task of its own, so the page keeps its frames while a full file streams in (TC-UI-01).

import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { rust } from '@codemirror/lang-rust';
import { ensureSyntaxTree, HighlightStyle, language, syntaxHighlighting, syntaxTreeAvailable, type LanguageSupport } from '@codemirror/language';
import { Compartment, EditorSelection, EditorState, type Extension, type Transaction } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { createEffect, createMemo, on, onCleanup, onMount } from 'solid-js';
import { claimFrame } from '../../lib/frames';
import { STREAM_STEP_LINES, streamEdit, streamStep, streamText, heldAll, type HeldStream, type StreamSource } from './codeStream';

/** Language support from a file name. */
export function languageFor(path: string | null | undefined): LanguageSupport | null {
  const ext = (path ?? '').toLowerCase().split('.').pop() ?? '';
  switch (ext) {
    case 'ts':
      return javascript({ typescript: true });
    case 'tsx':
      return javascript({ typescript: true, jsx: true });
    case 'js':
    case 'mjs':
    case 'cjs':
      return javascript();
    case 'jsx':
      return javascript({ jsx: true });
    case 'css':
    case 'scss':
      return css();
    case 'html':
    case 'htm':
    case 'svg':
      return html();
    case 'json':
      return json();
    case 'md':
    case 'markdown':
      return markdown();
    case 'py':
      return python();
    case 'rs':
      return rust();
    default:
      return null;
  }
}

/**
 * Syntax colours from the design tokens (shared with the merge view). Names (variables,
 * properties, attributes) keep the text colour, as in the design: a style for them would wrap
 * each one in a span of its own, which a streaming file redraws many times a second.
 */
export const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.moduleKeyword], color: 'var(--code-keyword)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--code-string)' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--ink-muted)', fontStyle: 'italic' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--code-keyword)' },
  { tag: [t.typeName, t.className], color: 'var(--decision-ink)' },
  { tag: [t.heading], fontWeight: '600' },
  { tag: [t.link, t.url], color: 'var(--action-ink)', textDecoration: 'underline' },
  { tag: [t.tagName], color: 'var(--code-keyword)' },
]);

/** Editor chrome from the design tokens (shared with the merge view). */
export const theme = EditorView.theme({
  '&': {
    fontFamily: 'var(--font-mono)',
    fontSize: '12px',
    color: 'var(--ink)',
    backgroundColor: 'var(--surface)',
  },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '20px' },
  '.cm-content': { padding: '10px 0', caretColor: 'transparent' },
  '.cm-gutters': { backgroundColor: 'transparent', border: 'none', color: 'var(--code-line-no)' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 12px 0 8px', minWidth: '36px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-line': { padding: '0 16px 0 0' },
});

export interface CodeViewProps {
  /**
   * Text to show. When it extends the previous text the view appends; when `firstLine` moved on
   * as well, it also drops the lines that left the top; otherwise it replaces.
   */
  text?: string;
  /** A live stream to follow instead of `text`: the inspector's file as an agent writes it. */
  stream?: StreamSource | null;
  path?: string | null;
  /** Number of the first line of `text`, 1-based. A stream carries its own. */
  firstLine?: number;
  /** Every line was written in this turn: green wash and "+" line numbers. */
  added?: boolean;
  /** Keep the newest line in view while streaming. */
  follow?: boolean;
  /** Blinking caret after the last character. */
  caret?: boolean;
  /** Wrap long lines (the default). A streaming view keeps them whole, which is cheaper to lay out. */
  wrap?: boolean;
  maxHeight?: string;
  label?: string;
}

/** How long after a wheel turn, touch or key press a scroll counts as the reader's own. */
const USER_SCROLL_MS = 600;

/** Steps parsed before the screen is updated even if lines are still waiting (a fast stream). */
const STEPS_PER_UPDATE = 4;

/**
 * Lines in the first screen update. Each update then takes twice as many until a step is a whole
 * one: the browser has yet to compile what parses and draws them, and until then every line costs
 * several times what it will.
 */
const FIRST_LINES = 10;

/** How long one task goes on with what the editor has not parsed yet. */
const PARSE_MS = 4;

/**
 * The editor reads the page's selection after every redraw. When the page has no selection at
 * all, Chromium lays the page out again to answer, so a view that redraws 30 times a second
 * would force 30 layouts a second. A collapsed selection at the top of the page, where reading
 * starts anyway, is invisible and lets the browser answer from its cache.
 */
function keepSelection(doc: Document): void {
  const selection = doc.getSelection();
  if (selection && selection.rangeCount === 0 && doc.body) selection.collapse(doc.body, 0);
}

/**
 * Whether the editor has parsed all it holds. If it has not, it goes on for a while: whatever is
 * left would be parsed together with the next new lines, in one go.
 */
function parsed(state: EditorState): boolean {
  if (!state.facet(language) || syntaxTreeAvailable(state, state.doc.length)) return true;
  ensureSyntaxTree(state, state.doc.length, PARSE_MS);
  return false;
}

/**
 * Has the editor look at a place just above what it shows. While the end of the document is among
 * the lines it draws, new ones are drawn with it, up to a hundred, though the reader sees only the
 * last of them. After this it draws only those. To be followed by the update with the new lines in
 * the same task, so nobody sees it.
 */
function lookUp({ state, viewport }: EditorView): Transaction {
  const above = Math.max(1, state.doc.lineAt(viewport.from).number - 2);
  return state.update({ effects: EditorView.scrollIntoView(state.doc.line(above).from, { y: 'start' }) });
}

export function CodeView(props: CodeViewProps) {
  let host!: HTMLDivElement;
  let view: EditorView | undefined;
  const lang = new Compartment();
  const gutter = new Compartment();
  let stuckToBottom = true;
  // What the editor shows, kept here so an update never reads the whole document back: the
  // text (text mode) or the part of the stream (stream mode), and the number of its first line.
  let shown = props.text ?? '';
  let held: HeldStream | null = props.stream ? heldAll(props.stream) : null;
  let firstNumber = props.stream ? props.stream.first + 1 : (props.firstLine ?? 1);
  let timer: ReturnType<typeof setTimeout> | undefined;

  // Line numbers read the offset when they are drawn; every edit that moves it also changes the
  // document, which redraws them.
  const numbers = (): Extension => lineNumbers({ formatNumber: (n) => `${props.added ? '+' : ''}${n + firstNumber - 1}` });
  const following = () => !!props.follow && stuckToBottom;
  // Following keeps the newest line in view from its start, so a long line (one still being
  // written, or the one a page opening mid-turn finds) does not pull the others sideways. This goes
  // at the end of an update. The editor cuts a place to scroll to off at the length the text had
  // before it, but not the place of the selection, which goes to the end and back: the reader keeps
  // what they selected, as only what an update comes to in the end is drawn.
  const toEnd = (state: EditorState): Transaction[] => {
    const { doc, selection } = state;
    const end = state.update({ selection: EditorSelection.cursor(props.wrap === false ? doc.lineAt(doc.length).from : doc.length), scrollIntoView: true });
    return [end, end.state.update({ selection })];
  };

  onMount(() => {
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: props.stream ? streamText(props.stream) : shown,
        extensions: [
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          EditorView.contentAttributes.of({ 'aria-label': props.label ?? 'Code', 'aria-readonly': 'true' }),
          gutter.of(numbers()),
          lang.of(languageFor(props.path) ?? []),
          syntaxHighlighting(highlight),
          theme,
          props.wrap === false ? [] : EditorView.lineWrapping,
        ],
      }),
    });
    // Read-only code has nothing to focus inside, so the scroller itself takes the keyboard: Tab
    // reaches it and the arrow keys scroll it, through lines too long for the view as well.
    const s = view.scrollDOM;
    s.tabIndex = 0;
    s.setAttribute('role', 'region');
    createEffect(() => s.setAttribute('aria-label', props.label ?? 'Code'));
    // Only the reader's own scrolling decides whether the view keeps following the newest line:
    // the editor moves the scroll position itself whenever lines come and go above the fold.
    let inputAt = -Infinity;
    let pressed = false;
    const input = () => (inputAt = performance.now());
    const press = () => ((pressed = true), input());
    const release = () => {
      if (pressed) (pressed = false), input();
    };
    s.addEventListener('wheel', input, { passive: true });
    s.addEventListener('touchmove', input, { passive: true });
    s.addEventListener('keydown', input);
    s.addEventListener('pointerdown', press);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    s.addEventListener('scroll', () => {
      if (!pressed && performance.now() - inputAt > USER_SCROLL_MS) return;
      stuckToBottom = s.scrollHeight - s.scrollTop - s.clientHeight < 24;
    });
    onCleanup(() => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
    });
    if (props.follow) keepSelection(host.ownerDocument);
    if (following()) view.dispatch(toEnd(view.state));
  });

  // Stream mode. Each step is parsed in a task of its own (building a transaction's state is
  // what parses its lines), and the steps reach the screen together, in one more task, once the
  // editor has caught up. One screen update draws only the lines that end up in view, where an
  // update per step would draw every line that streamed past.
  let pending: Transaction[] = [];
  // The look up that goes before them, if they need one.
  let before: Transaction | null = null;
  // What the screen shows; `held` runs ahead of it while steps are pending.
  let shownHeld = held;
  // The stream the last step went towards, and whether it left lines waiting.
  let seen = props.stream;
  let behind = false;
  // Whether the browser has yet to lay out what `show` changed.
  let fresh = false;
  // How many new lines a step takes.
  let stepLines = FIRST_LINES;
  const show = () => {
    if (!view) return;
    if (!pending.length) {
      shownHeld = held;
      return;
    }
    const [trs, up] = [pending, before];
    pending = [];
    before = null;
    if ((up ?? trs[0]).startState !== view.state || (up && !following())) {
      // The editor changed in between, or the reader went to look at something else: take the steps
      // again from what it shows.
      held = shownHeld;
      later();
      return;
    }
    if (up) view.dispatch(up);
    shownHeld = held;
    firstNumber = (held?.first ?? 0) + 1;
    view.dispatch(following() ? [...trs, ...toEnd(trs[trs.length - 1].state)] : trs);
    stepLines = Math.min(2 * stepLines, STREAM_STEP_LINES);
    // To lay out new lines, measure and paint them takes about as long as there is in a frame.
    fresh = true;
    claimFrame();
  };
  const work = () => {
    timer = undefined;
    const src = props.stream;
    if (!view || !src) return;
    if (fresh) {
      // Whoever asks the editor for a height has it measure itself: the browser lays the page out and
      // the editor scrolls. Here, in a task of its own, unless the frame has come first.
      fresh = false;
      view.lineBlockAtHeight(0);
      if (behind || src !== seen) later();
      return;
    }
    // A stream that started over replaces all there is, parsed or not.
    if (!pending.length && held?.epoch === src.epoch && !parsed(view.state)) {
      later();
      return;
    }
    const whole = stepLines === STREAM_STEP_LINES;
    if (pending.length < (whole ? STEPS_PER_UPDATE : 1)) {
      let base = pending.length ? pending[pending.length - 1].state : view.state;
      const next = streamStep(base.doc, held, src, stepLines);
      seen = src;
      behind = next?.more ?? false;
      if (next) {
        held = next.held;
        if (next.changes.length) {
          if (!pending.length && next.more && whole && following()) {
            before = lookUp(view);
            base = before.state;
          }
          const tr = base.update({ changes: next.changes });
          void tr.state; // parse now, in this task
          pending.push(tr);
        }
        later();
        return;
      }
    }
    // Caught up, or enough steps for one screen update.
    show();
    if (fresh || behind || props.stream !== seen) later();
  };
  const later = () => {
    if (timer === undefined) timer = setTimeout(work, 0);
  };
  createEffect(
    on(
      () => props.stream,
      (src) => {
        // The editor catches up in tasks of its own, after the one that brought the lines.
        if (src) later();
      },
      { defer: true },
    ),
  );
  onCleanup(() => {
    clearTimeout(timer);
    pending = [];
  });

  // Text mode.
  createEffect(
    on(
      () => [props.text, props.firstLine ?? 1] as const,
      ([text, first]) => {
        if (!view || props.stream || text === undefined) return;
        const edit = streamEdit(view.state.doc, shown, firstNumber, text, first);
        const renumber = first !== firstNumber;
        shown = text;
        firstNumber = first;
        if (edit) {
          const tr = view.state.update({ changes: edit.changes });
          view.dispatch(following() ? [tr, ...toEnd(tr.state)] : [tr]);
        } else if (renumber) {
          view.dispatch({ effects: gutter.reconfigure(numbers()) });
        }
      },
      { defer: true },
    ),
  );
  // Other changes go after the pending steps, so those still start from what the editor holds.
  // Whoever shows a stream may well work its path out again with every patch, though it rarely
  // changes.
  createEffect(
    on(
      createMemo(() => props.path),
      (p) => {
        show();
        view?.dispatch({ effects: lang.reconfigure(languageFor(p) ?? []) });
      },
      { defer: true },
    ),
  );
  createEffect(
    on(
      () => props.added,
      () => {
        show();
        view?.dispatch({ effects: gutter.reconfigure(numbers()) });
      },
      { defer: true },
    ),
  );
  onCleanup(() => view?.destroy());

  return (
    <div
      ref={host}
      class="code-view"
      data-added={props.added ? 'true' : 'false'}
      data-caret={props.caret ? 'true' : 'false'}
      style={{ 'max-height': props.maxHeight ?? '360px' }}
    />
  );
}
