// What the checks in a real browser share (TC-UI-01 and TC-UI-02): the app, built and served for
// measuring; a browser on a throwaway profile; the DevTools protocol; and what a trace says about
// the main thread.

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as viteBuild, createServer as createViteServer, preview as vitePreview } from 'vite';
import { WebSocket } from 'ws';

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO = resolve(APP, '../..');

// The app ---------------------------------------------------------------------------------------

/**
 * Serves the app on a free port and gives its origin: a production build with the diagnostics
 * switched on, or with `dev` the Vite dev server. `cleanups` gets what takes it down again.
 */
export async function serveApp({ dev, minify, prefix }, cleanups) {
  const port = await freePort();
  const configFile = join(APP, 'vite.config.ts');
  if (dev) {
    const vite = await createViteServer({ root: APP, configFile, logLevel: 'warn', clearScreen: false, server: { host: '127.0.0.1', port, strictPort: true } });
    await vite.listen();
    cleanups.push(() => vite.close());
  } else {
    const outDir = mkdtempSync(join(tmpdir(), `${prefix}dist-`));
    cleanups.push(() => removeTree(outDir));
    // The worker and the floor expose what they count to DevTools only in diagnostic builds.
    process.env.VITE_OFFICE_DIAGNOSTICS = '1';
    await viteBuild({ root: APP, configFile, mode: 'production', logLevel: 'warn', clearScreen: false, build: { outDir, emptyOutDir: true, minify } });
    const server = await vitePreview({ root: APP, configFile, logLevel: 'warn', clearScreen: false, build: { outDir }, preview: { host: '127.0.0.1', port, strictPort: true } });
    cleanups.push(() => new Promise((ok) => server.httpServer.close(() => ok())));
  }
  return `http://127.0.0.1:${port}`;
}

/**
 * Gives a function that loads what the browser tests use, which is TypeScript, by its path in the
 * app's folder. `cleanups` gets what ends it.
 */
export async function typeScript(cleanups) {
  const vite = await createViteServer({ root: APP, configFile: false, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false, ws: false, watch: null } });
  cleanups.push(() => vite.close());
  return (file) => vite.ssrLoadModule(`/${file}`);
}

// The browser and the DevTools protocol -------------------------------------------------------

/** The browsers to try, in order: the one asked for, else every Edge and Chrome installed. */
function findBrowsers(explicit) {
  const asked = explicit ?? process.env.TC_BROWSER;
  if (asked) {
    if (!existsSync(asked)) throw new Error(`no browser at ${asked}`);
    return [asked];
  }
  const local = process.env.LOCALAPPDATA;
  const candidates = [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    local && join(local, 'Google/Chrome/Application/chrome.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
  ];
  const found = candidates.filter((c) => c && existsSync(c));
  if (!found.length) throw new Error('No Edge or Chrome found; pass --browser <path> or set TC_BROWSER.');
  return found;
}

/**
 * Starts the first browser that opens DevTools. A managed machine may stop one from running
 * headless or with remote debugging (it then quits at once), so the next one is tried.
 * `options`: `headful`, the `prefix` of its profile's folder, and further command-line `args`.
 */
async function launchAnyBrowser(exes, options) {
  const failures = [];
  for (const exe of exes) {
    try {
      return await launchBrowser(exe, options);
    } catch (e) {
      failures.push(`${exe}: ${e instanceof Error ? e.message : e}`);
    }
  }
  throw new Error(`no browser opened DevTools (${failures.join('; ')})`);
}

async function launchBrowser(exe, options) {
  const profile = mkdtempSync(join(tmpdir(), options.prefix));
  try {
    return await startBrowser(exe, options, profile);
  } catch (e) {
    // A browser may still run on the profile although the process started here is gone.
    await closeBrowserIn(profile);
    try {
      await removeTree(profile);
    } catch (rm) {
      throw new Error(`${message(e)}; ${profile} is left behind: ${message(rm)}`);
    }
    throw e;
  }
}

async function startBrowser(exe, options, profile) {
  const args = [
    options.headful ? null : '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-sync',
    // No component downloads, background requests or crash handler: less going on beside the
    // measurement and less written to the profile (an Edge left running for a day had 450 MB).
    '--disable-component-update',
    '--disable-background-networking',
    '--disable-breakpad',
    '--disable-crash-reporter',
    // Edge on Windows may relaunch itself without its compatibility layer: the process started
    // here then quits while the relaunched browser runs on (Playwright passes this too).
    '--edge-skip-compat-layer-relaunch',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--window-size=1440,900',
    ...(options.args ?? []),
    'about:blank',
  ].filter(Boolean);
  const child = spawn(exe, args, { stdio: 'ignore' });
  let exited = null;
  let exitedAt = 0;
  child.once('exit', (code) => {
    exited = code ?? -1;
    exitedAt = Date.now();
  });
  // The browser writes its DevTools port and path here once it listens.
  const portFile = join(profile, 'DevToolsActivePort');
  const deadline = Date.now() + 30_000;
  for (;;) {
    if (existsSync(portFile)) {
      let text = '';
      try {
        text = readFileSync(portFile, 'utf8');
      } catch {
        // Still being written (Windows locks it meanwhile).
      }
      const [port, path] = text.split(/\r?\n/);
      // If the process started here has quit, this is a browser it relaunched. The run closes
      // that one through DevTools (`closeBrowserIn`), since it is not the child.
      if (port && path) return { child, profile, endpoint: `ws://127.0.0.1:${port}${path}` };
    }
    // A browser that may not run headless or with remote debugging quits at once; one that
    // relaunched itself opens DevTools a moment after the first process quit.
    if (exited !== null && Date.now() - exitedAt > 5_000) throw new Error(`the browser exited (${exited}) before opening DevTools`);
    if (Date.now() > deadline) {
      if (exited === null) {
        child.kill();
        await new Promise((ok) => (exited !== null ? ok() : child.once('exit', ok)));
      }
      throw new Error('the browser did not open DevTools within 30 s');
    }
    await sleep(50);
  }
}

/**
 * Closes the browser that listens on this profile's DevTools port, whichever process it is (a
 * browser that relaunched itself is not the child that was started). True when one was closed.
 */
async function closeBrowserIn(profile) {
  let text = '';
  try {
    text = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8');
  } catch {
    return false;
  }
  const [port, path] = text.split(/\r?\n/);
  if (!port || !path) return false;
  // The path names this browser, so no other one that took the port later can be closed.
  const close = (async () => {
    const cdp = await Cdp.connect(`ws://127.0.0.1:${port}${path}`);
    const dropped = new Promise((ok) => cdp.ws.once('close', ok));
    await cdp.send('Browser.close').catch(() => {});
    // It drops the connection as it quits.
    await Promise.race([dropped, sleep(5_000)]);
    cdp.close();
    return true;
  })().catch(() => false);
  return Promise.race([close, sleep(10_000).then(() => false)]);
}

/**
 * Deletes a folder. A browser that is quitting still writes to its profile and holds files there
 * for a moment, so each try walks the folder again, for up to about 15 s.
 */
async function removeTree(dir) {
  for (let attempt = 1; ; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
      return;
    } catch (e) {
      if (attempt === 20) throw e;
      await sleep(500);
    }
  }
}

/**
 * Clears what runs stopped halfway left in the temp folder: browser profiles, with any browser
 * still open on one, and build folders, all with this `prefix`. Only those over an hour old, so that
 * a run going on at the same time keeps its own. Returns a line for each folder.
 */
export async function sweepOldRuns(prefix) {
  const notes = [];
  const before = Date.now() - 60 * 60 * 1000;
  for (const name of readdirSync(tmpdir())) {
    if (!name.startsWith(prefix)) continue;
    const dir = join(tmpdir(), name);
    try {
      const stat = statSync(dir);
      // A browser still open on a profile keeps changing it, so its age is its creation time.
      if (!stat.isDirectory() || (stat.birthtimeMs || stat.mtimeMs) > before) continue;
      const closed = await closeBrowserIn(dir);
      await removeTree(dir);
      notes.push(`${closed ? 'closed the browser on and removed' : 'removed'} ${dir}`);
    } catch (e) {
      notes.push(`could not remove ${dir}: ${message(e)}`);
    }
  }
  return notes;
}

class Cdp {
  static async connect(url) {
    const ws = new WebSocket(url, { perMessageDeflate: false, maxPayload: 1024 * 1024 * 1024 });
    await new Promise((ok, fail) => {
      ws.once('open', ok);
      ws.once('error', fail);
    });
    return new Cdp(ws);
  }

  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Set();
    ws.on('message', (data) => {
      const msg = JSON.parse(String(data));
      if (msg.id !== undefined) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`));
        else p.resolve(msg.result);
        return;
      }
      for (const fn of this.listeners) fn(msg);
    });
    ws.on('close', () => {
      for (const p of this.pending.values()) p.reject(new Error(`${p.method}: the DevTools connection closed`));
      this.pending.clear();
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      // Nobody would ever answer.
      if (this.ws.readyState !== WebSocket.OPEN) throw new Error(`${method}: the DevTools connection is closed`);
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
    });
  }

  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  close() {
    this.ws.close();
  }
}

export async function evaluate(cdp, sessionId, expression) {
  const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (r.exceptionDetails) throw new Error(`in the page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value;
}

export async function waitFor(what, fn, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}

/**
 * Starts a browser: the one asked for, else the first of those installed that opens DevTools. Gives
 * the connection to it and what it calls itself. `cleanups` gets what closes it.
 */
export async function openBrowser(options, cleanups) {
  const browser = await launchAnyBrowser(findBrowsers(options.browser), options);
  cleanups.push(async () => {
    await sleep(100);
    const { child } = browser;
    const gone = () => child.exitCode !== null || child.signalCode !== null;
    if (!gone()) child.kill();
    await new Promise((ok) => (gone() ? ok() : child.once('exit', ok)));
    // A browser the child relaunched outlives it; close that one as well.
    await closeBrowserIn(browser.profile);
    await removeTree(browser.profile);
  });
  const cdp = await Cdp.connect(browser.endpoint);
  cleanups.push(async () => {
    await cdp.send('Browser.close').catch(() => {});
    cdp.close();
  });
  const { product } = await cdp.send('Browser.getVersion');
  return { cdp, name: `${product}${options.headful ? '' : ' (headless)'}` };
}

/**
 * Attaches to the browser's page and gives the session. `logged` collects the warnings and errors of
 * whatever runs in it, and `thrown` the exceptions that nobody caught. The page moves things for
 * whoever looks at it, even on a machine whose own animations are switched off.
 */
export async function openPage(cdp, logged, thrown) {
  const { targetInfos } = await cdp.send('Target.getTargets');
  const blank = targetInfos.find((t) => t.type === 'page') ?? { targetId: (await cdp.send('Target.createTarget', { url: 'about:blank' })).targetId };
  const { sessionId: page } = await cdp.send('Target.attachToTarget', { targetId: blank.targetId, flatten: true });
  await cdp.send('Page.enable', {}, page);
  await cdp.send('Runtime.enable', {}, page);
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] }, page);
  cdp.on((msg) => {
    if (msg.sessionId !== page) return;
    if (msg.method === 'Runtime.consoleAPICalled' && (msg.params.type === 'warning' || msg.params.type === 'error')) {
      if (logged.length < 50) logged.push(`${msg.params.type}: ${msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      if (thrown.length < 50) thrown.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    }
  });
  return page;
}

/** A page that throws while it is measured is no better than one that is too slow. */
export function exceptionsCheck(thrown) {
  return { pass: thrown.length === 0, detail: thrown.length ? `${thrown.length} not caught: ${thrown.join('; ')}` : 'none that nobody caught' };
}

// The trace -------------------------------------------------------------------------------------

/** Records a performance trace while `run` does, and gives its events. */
export async function traceOf(cdp, categories, run) {
  const trace = [];
  const stopListening = cdp.on((msg) => {
    if (msg.method === 'Tracing.dataCollected') for (const e of msg.params.value) trace.push(e);
  });
  const traced = new Promise((ok) => {
    const off = cdp.on((msg) => {
      if (msg.method === 'Tracing.tracingComplete') {
        off();
        ok(msg.params);
      }
    });
  });
  await cdp.send('Tracing.start', {
    transferMode: 'ReportEvents',
    traceConfig: {
      recordMode: 'recordAsMuchAsPossible',
      includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'toplevel', 'v8.execute', 'blink.user_timing', '__metadata', ...categories],
    },
  });
  await run();
  await cdp.send('Tracing.end');
  const { dataLossOccurred } = await traced;
  stopListening();
  // A task that is missing cannot be too long.
  if (dataLossOccurred) throw new Error('the browser lost a part of the trace');
  return trace;
}

const TASK_NAMES = new Set(['RunTask', 'ThreadControllerImpl::RunTask']);
/** Trace events that mean JavaScript ran inside a task. */
const JS_NAMES = new Set([
  'FunctionCall',
  'EvaluateScript',
  'v8.callFunction',
  'v8.run',
  'v8.compile',
  'v8.compileModule',
  'v8.evaluateModule',
  'TimerFire',
  'FireAnimationFrame',
  'FireIdleCallback',
  'EventDispatch',
  'HandlePostMessage',
  'RunMicrotasks',
]);

/**
 * Self time per function for the CPU samples taken between `from` and `to` (trace clock, µs), and
 * time including callees for the app's own functions. The profile and the trace share one clock.
 */
function hottest(profile, from, to, frame) {
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const self = new Map();
  const total = new Map();
  let at = profile.startTime;
  for (let i = 0; i < profile.samples.length; i++) {
    at += profile.timeDeltas[i];
    if (at < from || at > to) continue;
    const step = (profile.timeDeltas[i + 1] ?? 0) / 1000;
    const leaf = nodes.get(profile.samples[i]);
    const key = frame(leaf.callFrame);
    self.set(key, (self.get(key) ?? 0) + step);
    const seen = new Set();
    for (let id = leaf.id; id !== undefined; id = parent.get(id)) {
      const f = nodes.get(id).callFrame;
      if (!f.url.includes('/src/')) continue;
      const k = frame(f);
      if (seen.has(k)) continue;
      seen.add(k);
      total.set(k, (total.get(k) ?? 0) + step);
    }
  }
  const top = (m, n) =>
    [...m]
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([k, v]) => `${round(v)} ms ${k}`);
  return { self: top(self, 10), appIncludingCallees: top(total, 8) };
}

/** The main threads of the page at `origin`, each as `process:thread`. */
export function mainThreads(events, origin) {
  const threadName = new Map();
  for (const e of events) if (e.ph === 'M' && e.name === 'thread_name') threadName.set(`${e.pid}:${e.tid}`, e.args?.name);
  // The renderer that shows the app: from the frames listed when tracing started, else the one
  // that ran the app's scripts.
  const started = events.find((e) => e.name === 'TracingStartedInBrowser');
  const pids = new Set((started?.args?.data?.frames ?? []).filter((f) => String(f.url ?? '').startsWith(origin)).map((f) => f.processId));
  if (!pids.size) for (const e of events) if (e.name === 'FunctionCall' && String(e.args?.data?.url ?? '').startsWith(origin)) pids.add(e.pid);
  const mains = new Set([...threadName].filter(([k, n]) => n === 'CrRendererMain' && pids.has(Number(k.split(':')[0]))).map(([k]) => k));
  if (!mains.size) throw new Error('the trace has no main thread for the app page');
  return mains;
}

/**
 * The main thread of the page at `origin`: every task in the trace, how long they took, and what was
 * in those over `limitMs`.
 */
export function analyse(events, origin, limitMs, profile = null) {
  const mains = mainThreads(events, origin);
  const onMain = events.filter((e) => e.ph === 'X' && typeof e.dur === 'number' && mains.has(`${e.pid}:${e.tid}`)).sort((a, b) => a.ts - b.ts || b.dur - a.dur);
  const tasks = [];
  let end = -Infinity;
  for (const e of onMain) {
    if (!TASK_NAMES.has(e.name) || e.ts < end) continue;
    tasks.push({ ts: e.ts, dur: e.dur, waited: e.dur - (e.tdur ?? e.dur), inner: [] });
    end = e.ts + e.dur;
  }
  // What ran inside each task.
  let t = 0;
  for (const e of onMain) {
    if (TASK_NAMES.has(e.name)) continue;
    while (t < tasks.length && tasks[t].ts + tasks[t].dur < e.ts) t++;
    if (t < tasks.length && e.ts >= tasks[t].ts) tasks[t].inner.push(e);
  }
  const first = tasks.length ? tasks[0].ts : 0;
  const last = tasks.length ? tasks[tasks.length - 1].ts + tasks[tasks.length - 1].dur : 0;
  const summary = tasks.map((task) => ({
    atMs: round((task.ts - first) / 1000),
    ms: round(task.dur / 1000),
    js: task.inner.some((e) => JS_NAMES.has(e.name)),
    task,
  }));
  const ms = summary.map((s) => s.ms).sort((a, b) => a - b);
  const pct = (q) => (ms.length ? ms[Math.min(ms.length - 1, Math.floor(q * ms.length))] : 0);
  const busy = ms.reduce((a, b) => a + b, 0);
  const waited = tasks.reduce((sum, task) => sum + task.waited, 0) / 1000;
  const frame = (f) => `${f.functionName || '(anonymous)'} ${String(f.url ?? '').replace(origin, '').replace(/\?.*$/, '')}:${(f.lineNumber ?? 0) + 1}`;
  const describe = (s) => ({
    atMs: s.atMs,
    ms: s.ms,
    js: s.js,
    inside: s.task.inner
      .slice()
      .sort((a, b) => b.dur - a.dur)
      .slice(0, 6)
      .map((e) => {
        const d = e.args?.data ?? {};
        const where = d.functionName || d.url ? ` ${d.functionName || '(anonymous)'} ${String(d.url ?? '').replace(origin, '')}:${d.lineNumber ?? ''}` : d.type ? ` ${d.type}` : '';
        return `${e.name}${where} ${round(e.dur / 1000)} ms`;
      }),
    // With --profile: what forced a layout in the middle of the task.
    forcedLayouts: s.task.inner
      .filter((e) => e.name === 'Layout' && e.args?.beginData?.stackTrace?.length)
      .map((e) => `${round(e.dur / 1000)} ms from ${e.args.beginData.stackTrace.slice(0, 4).map(frame).join(' < ')}`),
    // With --profile: the functions the samples landed in.
    hottest: profile ? hottest(profile, s.task.ts, s.task.ts + s.task.dur, frame) : undefined,
  });
  return {
    mainThreads: mains.size,
    tasks: summary.length,
    windowMs: round((last - first) / 1000),
    busyMs: round(busy),
    busyShare: last > first ? round(busy / ((last - first) / 1000)) : 0,
    // How much of that the thread had to wait for a processor.
    waitedShare: busy ? round(waited / busy) : 0,
    p50Ms: pct(0.5),
    p95Ms: pct(0.95),
    p99Ms: pct(0.99),
    maxMs: ms.length ? ms[ms.length - 1] : 0,
    maxJsMs: Math.max(0, ...summary.filter((s) => s.js).map((s) => s.ms)),
    overLimit: summary.filter((s) => s.ms > limitMs).map(describe),
    // The longest tasks whatever their length, to see how much room is left.
    longest: summary
      .slice()
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 5)
      .map(describe),
  };
}

// Small things --------------------------------------------------------------------------------

function freePort() {
  return new Promise((ok, fail) => {
    const s = createNetServer();
    s.unref();
    s.once('error', fail);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });
}

export function sleep(ms) {
  return new Promise((ok) => setTimeout(ok, ms));
}

export function message(e) {
  return e instanceof Error ? e.message : String(e);
}

export function round(n) {
  return Math.round(n * 100) / 100;
}
