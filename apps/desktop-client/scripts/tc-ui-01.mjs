#!/usr/bin/env node
// TC-UI-01, main-thread isolation (QA plan; implementation plan P2.2 and P2.9).
//
// Streams 10,000 lines of code and 10,000 lines of reasoning for each of 8 agents at once while
// the Inspector shows one agent's live code in CodeMirror 6, records a DevTools performance trace
// of that window, and checks two things:
//   - no main-thread task that runs JavaScript takes longer than 16 ms;
//   - the SharedWorker's ring buffers hold at most 5,000 lines per agent and stream.
// It also checks that the code view ends up with exactly the last 5,000 lines, numbered from
// where the buffer starts, with the newest one in view, and that no exception goes uncaught.
//
// Everything on the client side is the real thing: the app's build, the SharedWorker data layer,
// the office store, the Office screen and the Inspector drawer, in headless Edge or Chrome (the
// engine behind WebView2). The daemon is a stand-in that speaks the wire protocol
// (ADR-0011): it answers the handshake with a snapshot of 8 working agents and then streams.
//
//   node scripts/tc-ui-01.mjs [--agents 8] [--lines 10000] [--per-batch 50] [--every 16]
//                             [--browser <path>] [--headful] [--out <file>] [--trace <file>]
//                             [--profile] [--dev]
//
// By default the app is a production build (what the desktop shell ships), built with the
// stream-buffer diagnostics switched on; --dev runs the Vite dev server instead.
//
// --profile also samples the page's JavaScript and records the stacks of forced layouts, to
// show what the slowest tasks spent their time on (the timings then include the overhead).
//
// The browser comes from --browser or $TC_BROWSER, else the first of the usual Edge and Chrome
// install paths that starts (a managed machine may keep one from running headless). It runs on a
// throwaway profile in the temp folder, which the run closes and deletes when it ends; what a run
// stopped halfway left there (a profile, perhaps with its browser still open) is cleared by the
// next run once it is an hour old.
//
// The 16 ms budget is a timing check, so it needs a quiet machine with steady clocks. On a power
// plan that lets the processor slow down between bursts of work (the Windows default, Balanced),
// a rendering frame now and then takes several times as long as the same work a moment earlier;
// use a high-performance plan, or a dedicated runner, when the result has to be trusted.
//
// Exit code 0 when every check passes, 1 when one fails, 2 when the run itself failed or proves
// nothing: when task lengths fail while the stand-in daemon could not keep its own pace, the
// machine was short of CPU and the run should be repeated on a quiet one.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { decode, encode } from '@msgpack/msgpack';
import { WebSocketServer } from 'ws';
import { analyse, evaluate, exceptionsCheck, message, openBrowser, openPage, REPO, round, serveApp, sleep, sweepOldRuns, traceOf, waitFor } from './harness.mjs';

/** What this check leaves in the temp folder while it runs begins with this. */
const PREFIX = 'tc-ui-01-';
/** The TC's budget for one main-thread task. */
const TASK_LIMIT_MS = 16;
/** `RING_CAPACITY` in src/data/streams.ts. */
const RING_CAPACITY = 5000;
const TOKEN = 'tc-ui-01-token';
const NAMES = ['Kai', 'Omar', 'Ravi', 'Mia', 'Lena', 'Theo', 'Sana', 'Juno', 'Ines', 'Arlo', 'Nia', 'Pax'];

// Arguments ---------------------------------------------------------------------------------

function parseArgs(argv) {
  const opts = { agents: 8, lines: 10_000, perBatch: 50, every: 16, browser: null, headful: false, out: null, trace: null, profile: false, dev: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === '--agents') opts.agents = Number(value());
    else if (a === '--lines') opts.lines = Number(value());
    else if (a === '--per-batch') opts.perBatch = Number(value());
    else if (a === '--every') opts.every = Number(value());
    else if (a === '--browser') opts.browser = value();
    else if (a === '--headful') opts.headful = true;
    else if (a === '--out') opts.out = value();
    else if (a === '--trace') opts.trace = value();
    else if (a === '--profile') opts.profile = true;
    else if (a === '--dev') opts.dev = true;
    else if (a === '--help' || a === '-h') {
      const header = readFileSync(fileURLToPath(import.meta.url), 'utf8').split(/\r?\n/).slice(1);
      console.log(header.slice(0, header.findIndex((l) => !l.startsWith('//'))).join('\n').replace(/^\/\/ ?/gm, ''));
      process.exit(0);
    } else throw new Error(`unknown argument ${a}`);
  }
  if (!(opts.agents >= 1 && opts.agents <= NAMES.length)) throw new Error(`--agents must be 1 to ${NAMES.length}`);
  for (const k of ['lines', 'perBatch', 'every']) if (!(opts[k] > 0)) throw new Error(`--${k} must be positive`);
  opts.out = resolve(opts.out ?? join(REPO, 'target', 'tc-ui-01', 'report.json'));
  return opts;
}

// The office the stand-in daemon serves ------------------------------------------------------

/** The golden snapshot (crates/office-protocol fixtures) grown to `agents` working agents. */
function stressSnapshot(agents) {
  const fixtures = JSON.parse(readFileSync(join(REPO, 'crates/office-protocol/fixtures/parity/parity.json'), 'utf8'));
  const golden = Object.values(fixtures).find((f) => f.json?.type === 'OfficeSnapshot');
  if (!golden) throw new Error('no OfficeSnapshot in the parity fixtures');
  const snap = structuredClone(golden.json.snapshot);
  const [agent] = snap.agents;
  const [task] = snap.tasks;
  const id = (prefix, i) => (i === 0 ? null : `${prefix}_01stress${String(i).padStart(18, '0')}`);
  const cols = 4;
  const slots = [];
  const furniture = [];
  snap.agents = [];
  snap.tasks = [];
  for (let i = 0; i < agents; i++) {
    const x = 1 + 3 * (i % cols);
    const y = 1 + 4 * Math.floor(i / cols);
    const slotId = `${String.fromCharCode(65 + Math.floor(i / cols))}${(i % cols) + 1}`;
    const agentId = id('agt', i) ?? agent.id;
    const taskId = id('tsk', i) ?? task.id;
    slots.push({ id: slotId, agent_id: agentId, x, y, wing: 0, facing: 'SOUTH', access: { x: x + 1, y: y + 1 }, seat: { x: x + 1, y: y + 1.55 } });
    furniture.push({ id: `desk-${slotId}`, kind: 'DESK', x, y, w: 2, h: 1, blocks: true });
    snap.agents.push({
      ...agent,
      id: agentId,
      name: NAMES[i],
      desk_slot: slotId,
      desk_x: x + 1,
      desk_y: y + 1.55,
      current_task_id: taskId,
      state: 'CODING',
      status_bubble: `Writing ${codePath(i)}`,
    });
    snap.tasks.push({
      ...task,
      id: taskId,
      key: `TSK-${task.seq + i}`,
      seq: task.seq + i,
      title: `Stream test ${i + 1}`,
      assigned_agent_id: agentId,
      depends_on: [],
      board_rank: `a${i}`,
    });
  }
  const w = 1 + 3 * cols + 2;
  const h = 1 + 4 * Math.ceil(agents / cols) + 1;
  snap.layout = {
    ...snap.layout,
    tiles_w: w,
    tiles_h: h,
    walkable: new Array(w * h).fill(1),
    desk_slots: slots,
    furniture,
    zones: [{ id: 'base', kind: 'BASE', label: 'Office', x: 0, y: 0, w, h }],
    ceo_desk: { x: w - 1.5, y: 1.5 },
  };
  // Nobody has streamed yet: every line the rings and the code view hold comes in the run.
  snap.streams = [];
  return snap;
}

const codePath = (agent) => `src/stress/agent-${agent + 1}.ts`;

/** Line `n` of the file agent `agent` writes: plausible TypeScript, so highlighting has work. */
function codeLine(agent, n) {
  const k = Math.floor(n / 6);
  switch (n % 6) {
    case 0:
      return `export function handle${k}(input: Input${agent}): Output {`;
    case 1:
      return `  const rows = input.items.filter((item) => item.rank > ${k % 97} && item.owner === 'agent-${agent}');`;
    case 2:
      return `  // Keep the board sorted by rank; ${k} handlers so far.`;
    case 3:
      return `  const total = rows.reduce((sum, row) => sum + row.points * ${(k % 9) + 1}, 0);`;
    case 4:
      return `  return { ok: true, total, label: \`batch ${k}\` };`;
    default:
      return '}';
  }
}

function thoughtLine(agent, n) {
  return `${NAMES[agent]}, step ${n}: the drop handler has to roll back on a 409 before the card moves.`;
}

/**
 * The text of each batch: `perBatch` lines, cut in the middle of the last one so the client also
 * sees lines that arrive in two pieces. Together the batches are every line followed by "\n".
 */
function* batches(lineAt, total, perBatch) {
  let n = 0;
  let rest = '';
  while (n < total || rest) {
    let text = rest;
    rest = '';
    const end = Math.min(total, n + perBatch);
    while (n < end) {
      const line = `${lineAt(n)}\n`;
      n++;
      if (n === end && end < total) {
        const half = Math.ceil(line.length / 2);
        text += line.slice(0, half);
        rest = line.slice(half);
      } else {
        text += line;
      }
    }
    yield text;
  }
}

// The stand-in daemon -------------------------------------------------------------------------

async function startDaemon(snapshot, opts) {
  const projectId = snapshot.project.id;
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0, path: '/v1' });
  await new Promise((ok, fail) => {
    wss.once('listening', ok);
    wss.once('error', fail);
  });
  const clients = new Set();
  const commands = [];
  const envelope = (event, seq = 0) => ({ v: 1, seq, ts: Date.now(), project_id: projectId, event });
  const send = (ws, frame) => ws.send(encode(frame));

  wss.on('connection', (ws) => {
    ws.on('message', (data, binary) => {
      const frame = binary ? decode(data) : JSON.parse(String(data));
      if (frame.type === 'Hello') {
        if (frame.token !== TOKEN) return ws.close(4001, 'bad token');
        send(ws, { type: 'Welcome', daemon_version: '0.0.0-tc-ui-01', protocol: 1, session_id: 'ses_tc_ui_01', project_id: projectId, replay: false });
        send(ws, { type: 'Envelope', envelope: envelope({ type: 'OfficeSnapshot', snapshot }, snapshot.last_seq) });
        clients.add(ws);
      } else if (frame.type === 'Command') {
        commands.push(frame.command.type);
        const error = { code: 'ERR_NOT_FOUND', message: `The TC-UI-01 stand-in daemon does not answer ${frame.command.type}.` };
        send(ws, { type: 'Envelope', envelope: envelope({ type: 'CommandAck', request_id: frame.request_id, ok: false, error, result: null }) });
      } else if (frame.type === 'Ping') {
        send(ws, { type: 'Pong', nonce: frame.nonce });
      }
    });
    ws.on('close', () => clients.delete(ws));
  });

  // One generator per agent and stream; each tick sends every agent's next piece in one frame.
  const streams = [];
  for (let a = 0; a < opts.agents; a++) {
    const taskId = snapshot.agents[a].current_task_id;
    streams.push({ agent: snapshot.agents[a].id, taskId, kind: 'CODE', path: codePath(a), gen: batches((n) => codeLine(a, n), opts.lines, opts.perBatch) });
    streams.push({ agent: snapshot.agents[a].id, taskId, kind: 'THOUGHT', path: null, gen: batches((n) => thoughtLine(a, n), opts.lines, opts.perBatch) });
  }
  const sent = { ticks: 0, bytes: 0, chunks: 0, startedAt: 0, endedAt: 0 };

  /** Sends one tick; false once every stream is done. */
  const tick = () => {
    const events = [];
    for (const s of streams) {
      const next = s.gen.next();
      if (next.done) continue;
      events.push(envelope({ type: 'TokenStreamChunk', agent_id: s.agent, task_id: s.taskId, stream_type: s.kind, delta_text: next.value, path: s.path }));
    }
    if (!events.length) return false;
    const frame = encode({ type: 'Batch', events });
    for (const ws of clients) ws.send(frame);
    if (!sent.startedAt) sent.startedAt = performance.now();
    sent.ticks++;
    sent.chunks += events.length;
    sent.bytes += frame.byteLength;
    return true;
  };

  /** Ticks every `opts.every` ms until `ticks` more were sent (or everything). */
  const run = async (ticks = Infinity) => {
    const t0 = performance.now();
    let i = 0;
    while (i < ticks && tick()) {
      i++;
      const wait = t0 + i * opts.every - performance.now();
      if (wait > 0) await sleep(wait);
    }
    sent.endedAt = performance.now();
    sent.lastRun = { ticks: i, ms: sent.endedAt - t0 };
  };

  return {
    url: `ws://127.0.0.1:${wss.address().port}/v1`,
    clients,
    commands,
    sent,
    run,
    close: () =>
      new Promise((ok) => {
        for (const ws of clients) ws.terminate();
        wss.close(() => ok());
      }),
  };
}

// What the page and the worker show ------------------------------------------------------------

/** The Inspector's Live work section, and whether its code view is up. */
const LIVE = `(() => {
  const live = document.querySelector('section[aria-label="Live work"]');
  return live ? { code: !!live.querySelector('.code-view .cm-content'), origin: performance.timeOrigin } : null;
})()`;

/** The code view's document (CodeMirror keeps its view on the content element). */
const CODE_VIEW = `(() => {
  const content = document.querySelector('section[aria-label="Live work"] .code-view .cm-content');
  const view = content && (content.cmTile?.root?.view ?? content.cmView?.rootView?.view ?? null);
  const doc = view && view.state.doc;
  const numbers = [...document.querySelectorAll('section[aria-label="Live work"] .cm-lineNumbers .cm-gutterElement')]
    .map((e) => e.textContent).filter((t) => t && /\\d/.test(t));
  return {
    found: !!content,
    lines: doc ? doc.lines : null,
    first: doc ? doc.line(1).text : null,
    last: doc ? doc.line(doc.lines).text : null,
    lastNumber: numbers.length ? numbers[numbers.length - 1] : null,
    scroll: view ? { top: Math.round(view.scrollDOM.scrollTop), height: view.scrollDOM.scrollHeight, client: view.scrollDOM.clientHeight } : null,
    viewport: view ? { from: view.viewport.from, to: view.viewport.to, length: doc.length } : null,
    // How much the editor keeps in the DOM: what each redraw has to lay out.
    rendered: view ? { lines: content.querySelectorAll('.cm-line').length, elements: view.dom.getElementsByTagName('*').length, sample: content.querySelector('.cm-line:nth-last-child(3)')?.outerHTML ?? null } : null,
    tabs: [...document.querySelectorAll('section[aria-label="Live work"] [role="tab"]')].map((e) => e.textContent.trim()),
  };
})()`;

async function workerStats(cdp) {
  const { targetInfos } = await cdp.send('Target.getTargets');
  const worker = targetInfos.find((t) => t.type === 'shared_worker' && t.url.includes('data.worker'));
  if (!worker) return { kind: null, stats: null };
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: worker.targetId, flatten: true });
  const stats = await evaluate(cdp, sessionId, 'typeof self.__officeStreamStats === "function" ? self.__officeStreamStats() : null');
  await cdp.send('Target.detachFromTarget', { sessionId }).catch(() => {});
  return { kind: worker.type, stats };
}

// The run ----------------------------------------------------------------------------------------

async function main(opts) {
  const cleanups = [];
  const report = { tc: 'TC-UI-01', at: new Date().toISOString(), options: { ...opts, out: undefined }, checks: {}, pass: false };
  try {
    const snapshot = stressSnapshot(opts.agents);
    const watched = snapshot.agents[0];
    const swept = await sweepOldRuns(PREFIX);
    if (swept.length) report.swept = swept;
    const daemon = await startDaemon(snapshot, opts);
    cleanups.push(() => daemon.close());

    const origin = await serveApp({ dev: opts.dev, minify: !opts.profile, prefix: PREFIX }, cleanups);
    report.build = opts.dev ? 'vite dev server' : 'production build';
    const { cdp, name } = await openBrowser({ browser: opts.browser, headful: opts.headful, prefix: PREFIX }, cleanups);
    report.browser = name;
    // Warnings and errors the page logs while it streams (CodeMirror reports a viewport that
    // fails to settle this way).
    report.console = [];
    const thrown = [];
    const page = await openPage(cdp, report.console, thrown);

    const url = `${origin}/?daemon=${encodeURIComponent(daemon.url)}&token=${TOKEN}#/office?panel=inspect&agent=${encodeURIComponent(watched.id)}`;
    await cdp.send('Page.navigate', { url }, page);
    // The first visit may make Vite optimise dependencies and reload the page: wait until the
    // Inspector has been up on the same document for a while.
    let seen = null;
    await waitFor(
      'the Inspector to open',
      async () => {
        const live = await evaluate(cdp, page, LIVE);
        if (!live) return (seen = null);
        if (!seen || seen.origin !== live.origin) seen = { origin: live.origin, since: Date.now() };
        return Date.now() - seen.since > 2000 && daemon.clients.size > 0;
      },
      180_000,
    );

    // Warm-up: the code view mounts with the first lines; the trace covers streaming, not that.
    await daemon.run(2);
    await waitFor('the code view', async () => (await evaluate(cdp, page, LIVE))?.code, 30_000);

    const trace = await traceOf(cdp, opts.profile ? ['disabled-by-default-devtools.timeline.stack'] : [], async () => {
      if (opts.profile) {
        await cdp.send('Profiler.enable', {}, page);
        await cdp.send('Profiler.setSamplingInterval', { interval: 200 }, page);
        await cdp.send('Profiler.start', {}, page);
      }
      await daemon.run();
      // Let the last patches land and the editor finish what they started.
      await sleep(1500);
    });
    if (opts.trace) {
      mkdirSync(dirname(resolve(opts.trace)), { recursive: true });
      writeFileSync(resolve(opts.trace), JSON.stringify({ traceEvents: trace }));
    }

    const streamedMs = daemon.sent.endedAt - daemon.sent.startedAt;
    const measured = daemon.sent.lastRun;
    report.stream = {
      agents: opts.agents,
      linesPerStream: opts.lines,
      ticks: daemon.sent.ticks,
      chunks: daemon.sent.chunks,
      megabytes: round(daemon.sent.bytes / 1024 / 1024),
      seconds: round(streamedMs / 1000),
      linesPerSecond: Math.round((opts.agents * 2 * opts.lines) / (streamedMs / 1000)),
      // The stand-in daemon sends on a timer and never waits for the page, so falling far behind
      // its pace means the machine itself was short of CPU while the page was measured.
      measuredSeconds: round(measured.ms / 1000),
      plannedSeconds: round((measured.ticks * opts.every) / 1000),
      disturbed: measured.ms > measured.ticks * opts.every * 1.5 + 500,
      commandsAnswered: daemon.commands,
    };

    // 1. Main-thread tasks.
    const profile = opts.profile ? (await cdp.send('Profiler.stop', {}, page)).profile : null;
    const main = analyse(trace, origin, TASK_LIMIT_MS, profile);
    const longJs = main.overLimit.filter((t) => t.js);
    report.mainThread = main;
    report.checks.mainThread = {
      pass: longJs.length === 0,
      detail: longJs.length ? `${longJs.length} task(s) with JavaScript over ${TASK_LIMIT_MS} ms; the longest took ${Math.max(...longJs.map((t) => t.ms))} ms` : `no task with JavaScript over ${TASK_LIMIT_MS} ms (longest ${main.maxJsMs} ms)`,
    };

    // 2. The SharedWorker's ring buffers.
    const worker = await workerStats(cdp);
    report.worker = worker;
    const rings = (worker.stats ?? []).flatMap((a) => [
      { agentId: a.agentId, stream: 'THOUGHT', ...a.thought },
      ...a.files.map((f) => ({ agentId: a.agentId, stream: `CODE ${f.path}`, lines: f.lines, total: f.total })),
    ]);
    const overfull = rings.filter((r) => r.lines > RING_CAPACITY);
    const short = rings.filter((r) => r.total !== opts.lines);
    report.checks.workerRings = {
      pass: worker.kind === 'shared_worker' && rings.length === opts.agents * 2 && !overfull.length && !short.length,
      detail:
        worker.kind !== 'shared_worker'
          ? 'no SharedWorker found'
          : rings.length !== opts.agents * 2
            ? `expected ${opts.agents * 2} buffers, found ${rings.length}`
            : overfull.length
              ? `${overfull.length} buffer(s) over ${RING_CAPACITY} lines`
              : short.length
                ? `${short.length} buffer(s) received fewer than ${opts.lines} lines`
                : `${rings.length} buffers received ${opts.lines} lines each and hold at most ${Math.max(...rings.map((r) => r.lines))}`,
    };

    // 3. The code view holds exactly the newest lines, numbered from where the buffer starts, and
    // shows the last one.
    const view = await evaluate(cdp, page, CODE_VIEW);
    const held = Math.min(RING_CAPACITY, opts.lines);
    const expected = { lines: held, first: codeLine(0, opts.lines - held), last: codeLine(0, opts.lines - 1), lastNumber: `+${opts.lines}` };
    report.codeView = { ...view, expected };
    const { top, height, client } = view.scroll ?? { top: 0, height: Infinity, client: 0 };
    const viewOk = view.lines === expected.lines && view.first === expected.first && view.last === expected.last && view.lastNumber === expected.lastNumber && height - top - client < 24;
    report.checks.codeView = {
      pass: viewOk,
      detail: viewOk
        ? `${view.lines} lines, numbered ${opts.lines - held + 1} to ${opts.lines}, first and last lines as streamed, the last one in view`
        : `got ${view.lines} lines ending at ${view.lastNumber}, ${height - top - client} px above the end (first ${JSON.stringify(view.first)}, last ${JSON.stringify(view.last)}); expected ${JSON.stringify(expected)}`,
    };
    report.checks.exceptions = exceptionsCheck(thrown);

    report.pass = Object.values(report.checks).every((c) => c.pass);
    const c = report.checks;
    if (!report.pass && report.stream.disturbed && !c.mainThread.pass && c.workerRings.pass && c.codeView.pass && c.exceptions.pass) {
      const s = report.stream;
      report.inconclusive = `the stand-in daemon needed ${s.measuredSeconds} s for ${s.plannedSeconds} s of batches, so the machine was short of CPU and the task lengths prove nothing; run it again on a quiet machine`;
    }
  } catch (e) {
    report.error = e instanceof Error ? (e.stack ?? e.message) : String(e);
  } finally {
    for (const fn of cleanups.reverse()) {
      try {
        await fn();
      } catch (e) {
        // Keep cleaning up, and say what is left behind.
        (report.cleanup ??= []).push(message(e));
      }
    }
  }

  mkdirSync(dirname(opts.out), { recursive: true });
  writeFileSync(opts.out, JSON.stringify(report, null, 2));
  print(report, opts);
  process.exit(report.error || report.inconclusive ? 2 : report.pass ? 0 : 1);
}

function print(report, opts) {
  const line = (label, text) => console.log(`  ${label.padEnd(12)} ${text}`);
  console.log(`TC-UI-01: main-thread isolation while streaming${report.browser ? ` (${report.browser})` : ''}`);
  if (report.stream) {
    const s = report.stream;
    line('stream', `${s.agents} agents × ${s.linesPerStream.toLocaleString('en-US')} lines of code and of reasoning, ${s.ticks} batches over ${s.seconds} s (${s.linesPerSecond.toLocaleString('en-US')} lines/s, ${s.megabytes} MB)`);
    if (s.disturbed) line('', `the measured batches took ${s.measuredSeconds} s instead of ${s.plannedSeconds} s: the machine was short of CPU`);
  }
  if (report.mainThread) {
    const m = report.mainThread;
    line('main thread', `${m.tasks} tasks in ${m.windowMs} ms, ${Math.round(m.busyShare * 100)} % busy; p50 ${m.p50Ms} ms, p95 ${m.p95Ms} ms, p99 ${m.p99Ms} ms, longest ${m.maxMs} ms (with JavaScript ${m.maxJsMs} ms)`);
    for (const t of m.overLimit) {
      console.log(`      ${t.ms} ms at +${t.atMs} ms${t.js ? '' : ' (no JavaScript)'}: ${t.inside.join(' · ')}`);
      for (const f of t.forcedLayouts ?? []) console.log(`        forced layout ${f}`);
      if (t.hottest) {
        console.log(`        self time: ${t.hottest.self.join(' · ')}`);
        console.log(`        app code incl. callees: ${t.hottest.appIncludingCallees.join(' · ')}`);
      }
    }
  }
  for (const [name, c] of Object.entries(report.checks)) line(c.pass ? 'PASS' : 'FAIL', `${name}: ${c.detail}`);
  if (report.inconclusive) console.log(`  INCONCLUSIVE ${report.inconclusive}`);
  if (report.error) console.log(`  ERROR        ${report.error}`);
  for (const note of report.swept ?? []) line('swept', note);
  for (const note of report.cleanup ?? []) line('left behind', note);
  console.log(`  report       ${opts.out}`);
}

let opts;
try {
  opts = parseArgs(process.argv.slice(2));
} catch (e) {
  console.error(message(e));
  process.exit(2);
}
await main(opts);
