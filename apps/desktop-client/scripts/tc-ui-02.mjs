#!/usr/bin/env node
// TC-UI-02, the office floor under load (QA plan; implementation plan P3.10).
//
// Plays four offices on the real Office screen and counts what happens on the floor:
//   floor      8 people stream and walk at once, and the Inspector shows the code of one of them;
//   tc-ui-02   12 people walk at once on 32 × 24 tiles while desks are put up around them;
//   war-room   16 people in an office of three wings walk at once, 8 of them streaming, and in the
//              middle of it all night falls;
//   plan       the 8 people of the first one, in the plan view.
//
// In each of them it checks that
//   - nobody walks through anybody else, neither by the trips they made nor by the places they were
//     drawn at, and everybody arrives unless a desk is put up in their way;
//   - not one frame is drawn afterwards, when nobody has anything to do;
//   - everybody walks at once, the frame rate holds, a frame leaves no more garbage than it may, and
//     where somebody's code is shown no main-thread task that runs JavaScript takes longer than 16 ms.
// Then it leaves the floor and comes back a few times, and checks that the canvas is there in time and
// that nothing is left behind. No exception may go uncaught in all that time.
//
// The client is the real thing, as in TC-UI-01: a production build in headless Edge or Chrome. The
// office service is a stand-in (e2e/support/standin.ts) that plays the scenes of
// e2e/support/stress.ts. The numbers come from the floor's own counters (telemetry.ts), which only
// diagnostic builds have, and from a DevTools performance trace of the same seconds.
//
//   node scripts/tc-ui-02.mjs [--scene floor|tc-ui-02|war-room|plan] [--strict] [--density 1]
//                             [--browser <path>] [--headful] [--out <file>] [--trace <folder>]
//                             [--dev]
//
// Walks, idle frames, leaks and exceptions do not depend on the machine, and always count. How fast
// everything goes needs a graphics card and a quiet machine with steady clocks (see TC-UI-01): that is
// always reported, but counts only with --strict. So does whether all of them walk at once: at most
// four of them set out in a frame, and with hardly any frames the first is home before the last gets
// up. --density is the number of canvas px for each CSS px: 2 is a sharp screen.
//
// Exit code 0 when every check that counts passes, 1 when one fails, 2 when the run itself failed or
// proves nothing: when frame rates fail with --strict although the browser has no graphics card to
// draw with, or the machine was so busy that the stand-in could not keep its own pace or the page
// had to wait for a processor again and again.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { analyse, evaluate, exceptionsCheck, mainThreads, message, openBrowser, openPage, REPO, round, serveApp, sleep, sweepOldRuns, traceOf, typeScript, waitFor } from './harness.mjs';

/** What this check leaves in the temp folder while it runs begins with this. */
const PREFIX = 'tc-ui-02-';
/**
 * What each scene has to hold: so many frames a second, 99 % of them no longer than this, and no
 * task with JavaScript longer than that (plan P3.10, QA plan §2). A frame of 16.7 ms lasts up to a
 * millisecond more by the browser's clock. And no more KB of garbage a frame than this, from the whole
 * page.
 */
const LIMITS = {
  floor: { fps: 59.5, p99Ms: 17.7, taskMs: 16, garbageKb: 250 },
  'tc-ui-02': { fps: 58, garbageKb: 60 },
  'war-room': { fps: 55, garbageKb: 75 },
  plan: { fps: 59.5, p99Ms: 17.7, taskMs: 16, garbageKb: 250 },
};
/** From asking for a canvas to having one, in ms (issue #2), once the browser's own graphics run. */
const INIT_MS = 80;
/** The service sends what was streamed in batches of 16 ms (ARCHITECTURE.md). */
const BATCH_MS = 16;
/**
 * The page waits for a processor in 3 to 5 % of its working time on a quiet laptop, and in 11 %
 * while something else keeps four of its eight threads busy. From here on a run is disturbed.
 */
const WAITED_SHARE = 0.08;
/** For so long people have been writing before one watches. The code of one fills its view then. */
const WRITTEN_MS = 30_000;
/** How often it comes back to the floor. */
const VISITS = 6;

// Arguments ---------------------------------------------------------------------------------

function parseArgs(argv) {
  const opts = { scene: null, strict: false, density: 1, browser: null, headful: false, out: null, trace: null, dev: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === '--scene') opts.scene = value();
    else if (a === '--strict') opts.strict = true;
    else if (a === '--density') opts.density = Number(value());
    else if (a === '--browser') opts.browser = value();
    else if (a === '--headful') opts.headful = true;
    else if (a === '--out') opts.out = value();
    else if (a === '--trace') opts.trace = value();
    else if (a === '--dev') opts.dev = true;
    else if (a === '--help' || a === '-h') {
      const header = readFileSync(fileURLToPath(import.meta.url), 'utf8').split(/\r?\n/).slice(1);
      console.log(header.slice(0, header.findIndex((l) => !l.startsWith('//'))).join('\n').replace(/^\/\/ ?/gm, ''));
      process.exit(0);
    } else throw new Error(`unknown argument ${a}`);
  }
  if (opts.scene !== null && !Object.hasOwn(LIMITS, opts.scene)) throw new Error(`--scene must be one of ${Object.keys(LIMITS).join(', ')}`);
  if (!(opts.density > 0)) throw new Error('--density must be positive');
  opts.out = resolve(opts.out ?? join(REPO, 'target', 'tc-ui-02', 'report.json'));
  return opts;
}

// The page --------------------------------------------------------------------------------------

/** The Office screen is up, and its floor shows the office. */
const READY = `!!globalThis.__officeFloor && !!document.querySelector('.stage canvas') && document.fonts.status === 'loaded' && !document.querySelector('[aria-busy="true"]')`;

/** What the page draws with. The context made for the question is given back at once. */
const GRAPHICS = `(() => {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return null;
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const name = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return name;
})()`;
/** What drawing without a graphics card is called. */
const SOFTWARE = /swiftshader|llvmpipe|basic render|software/i;

/** How long it took until the floor had its canvas, in ms. */
const INIT = `performance.getEntriesByName('office-canvas:init').pop().duration`;

/** The buttons over the floor. */
const BUTTONS = { iso: 'Isometric view', plan: 'Plan view', day: 'Day lighting', night: 'Night lighting' };

/** Presses the one for this view or this lighting. */
const press = ({ cdp, page }, what) =>
  waitFor(BUTTONS[what], () => evaluate(cdp, page, `(() => { const button = document.querySelector('.stage button[aria-label="${BUTTONS[what]}"]'); button.click(); return button.getAttribute('aria-pressed') === 'true'; })()`), 10_000);

/** Opens the Office screen of an office, in a page that knows of no other. */
async function openOffice({ cdp, page, origin }, office, inspected) {
  await cdp.send('Page.navigate', { url: 'about:blank' }, page);
  // The worker that has the data of the office before ends a moment after its page.
  const workers = async () => (await cdp.send('Target.getTargets')).targetInfos.filter((t) => t.type === 'shared_worker');
  await waitFor('the data worker to end', async () => !(await workers()).length, 30_000);
  const query = new URLSearchParams({ daemon: office.url, token: office.token });
  const panel = inspected ? `?${new URLSearchParams({ panel: 'inspect', agent: inspected })}` : '';
  await cdp.send('Page.navigate', { url: `${origin}/?${query}#/office${panel}` }, page);
  await waitFor('the floor', () => evaluate(cdp, page, READY), 60_000);
}

const countersOf = ({ cdp, page }) => evaluate(cdp, page, 'globalThis.__officeFloor.report()');

/** What the page still holds once the garbage is collected. */
async function heldBy({ cdp, page }) {
  await cdp.send('HeapProfiler.collectGarbage', {}, page);
  const alive = async (type) => {
    const group = { objectGroup: 'tc-ui-02' };
    const { result } = await cdp.send('Runtime.evaluate', { expression: `${type}.prototype`, ...group }, page);
    const { objects } = await cdp.send('Runtime.queryObjects', { prototypeObjectId: result.objectId, ...group }, page);
    const { result: length } = await cdp.send('Runtime.callFunctionOn', { objectId: objects.objectId, functionDeclaration: 'function () { return this.length; }', returnByValue: true }, page);
    await cdp.send('Runtime.releaseObjectGroup', group, page);
    return length.value;
  };
  const held = { contexts: await alive('WebGL2RenderingContext'), textures: await alive('WebGLTexture'), buffers: await alive('WebGLBuffer'), canvases: await alive('HTMLCanvasElement') };
  const { jsEventListeners, nodes } = await cdp.send('Memory.getDOMCounters', {}, page);
  const { usedSize } = await cdp.send('Runtime.getHeapUsage', {}, page);
  return { ...held, listeners: jsEventListeners, nodes, heapKb: Math.round(usedSize / 1024) };
}

// The trace -------------------------------------------------------------------------------------

/** What the browser itself says about its pictures, counted without the floor's help. */
function picturesOf(events, mains) {
  const processes = new Set([...mains].map((main) => Number(main.split(':')[0])));
  const own = events.filter((e) => processes.has(e.pid)).sort((a, b) => a.ts - b.ts);
  const times = [];
  let last = null;
  for (const e of own) {
    if (e.name === 'DrawFrame') {
      if (last !== null) times.push((e.ts - last) / 1000);
      last = e.ts;
    } else if (e.name === 'NeedsBeginFrameChanged' && !e.args?.data?.needsBeginFrame) {
      // Nothing new to show from here on: the time to the next picture is no frame's length.
      last = null;
    }
  }
  times.sort((a, b) => a - b);
  const within = (share) => round(times[Math.max(0, Math.ceil(share * times.length) - 1)] ?? 0);
  const total = times.reduce((sum, ms) => sum + ms, 0);
  // Like the floor's own: how many took up to so many ms, but more than a tenth of a ms less.
  const histogram = new Map();
  for (const ms of times) histogram.set(Math.ceil(ms * 10) / 10, (histogram.get(Math.ceil(ms * 10) / 10) ?? 0) + 1);
  return {
    count: times.length,
    fps: total ? round((1000 * times.length) / total) : 0,
    p50: within(0.5),
    p95: within(0.95),
    p99: within(0.99),
    max: within(1),
    dropped: own.filter((e) => e.name === 'DroppedFrame').length,
    histogram: [...histogram],
  };
}

/** How often the garbage collector stopped the page, and how many bytes it freed. */
function collectionsOf(events, mains) {
  const all = events.filter((e) => (e.name === 'MinorGC' || e.name === 'MajorGC') && e.ph === 'X' && mains.has(`${e.pid}:${e.tid}`));
  return {
    count: all.length,
    longestMs: round(Math.max(0, ...all.map((e) => e.dur / 1000))),
    freed: all.reduce((sum, { args }) => sum + args.usedHeapSizeBefore - args.usedHeapSizeAfter, 0),
  };
}

// One scene -------------------------------------------------------------------------------------

/** Lets everything in the scene happen when it is due, and streams all the while. */
async function play(browser, office, scene, written) {
  const steps = [...scene.steps];
  const start = performance.now();
  let batches = 0;
  for (;;) {
    const at = performance.now() - start;
    if (at >= scene.watch) return { batches, planned: Math.floor(scene.watch / BATCH_MS) };
    while (steps.length && steps[0].at <= at) {
      const step = steps.shift();
      if (step.office) office.change(step.office, Date.now());
      if (step.events) office.send(step.events, Date.now());
      if (step.lighting) await press(browser, step.lighting);
    }
    const since = WRITTEN_MS + batches * BATCH_MS;
    const added = written(scene.writers, since, since + BATCH_MS);
    if (added.length) office.send(added, Date.now());
    batches++;
    await sleep(Math.max(0, start + batches * BATCH_MS - performance.now()));
  }
}

async function runScene(browser, office, name, scene, { atRest, auditWalks, written }, opts) {
  const { cdp, page, origin } = browser;
  await openOffice(browser, office, scene.inspected);
  const initMs = await evaluate(cdp, page, INIT);
  await press(browser, scene.view);
  await press(browser, 'day');
  if (scene.writers.length) office.send(written(scene.writers, 0, WRITTEN_MS), Date.now());
  await sleep(1500);

  const usedBefore = (await cdp.send('Runtime.getHeapUsage', {}, page)).usedSize;
  let sent;
  let during;
  const trace = await traceOf(cdp, ['disabled-by-default-devtools.timeline.frame'], async () => {
    await evaluate(cdp, page, 'globalThis.__officeFloor.reset()');
    sent = await play(browser, office, scene, written);
    during = await countersOf(browser);
  });
  const usedAfter = (await cdp.send('Runtime.getHeapUsage', {}, page)).usedSize;
  if (opts.trace) {
    mkdirSync(resolve(opts.trace), { recursive: true });
    writeFileSync(join(resolve(opts.trace), `${name}.json`), JSON.stringify({ traceEvents: trace }));
  }

  // Whoever is still on their way gets home.
  const asked = scene.steps.flatMap((step) => step.events ?? []).filter((e) => e.type === 'AgentWalkTriggered').length;
  let walks = await countersOf(browser);
  for (const end = Date.now() + 60_000; Date.now() < end && (walks.walking || walks.arrived + walks.stopped < asked); walks = await countersOf(browser)) await sleep(100);
  const made = await evaluate(cdp, page, 'globalThis.__officeFloor.made()');
  const { wrong, closest } = auditWalks(scene, made);

  // Then nobody has anything to do.
  office.change(atRest(scene.office), Date.now());
  await sleep(1500);
  const settled = await countersOf(browser);
  await sleep(2500);
  const idle = (await countersOf(browser)).scripts.count - settled.scripts.count;

  const mains = mainThreads(trace, origin);
  const { freed, ...collections } = collectionsOf(trace, mains);
  const tasks = analyse(trace, origin, LIMITS[name].taskMs ?? Infinity);
  const result = {
    scene: name,
    title: scene.title,
    seconds: scene.watch / 1000,
    initMs: round(initMs),
    disturbed: disturbanceOf(sent, tasks),
    // From the floor's counters, and from the browser's trace.
    frames: { ...rounded(during.frames), fps: round(during.fps), dropped: during.dropped },
    pictures: picturesOf(trace, mains),
    scripts: rounded(during.scripts),
    mainThread: tasks,
    walks: { asked, made: made.length, arrived: walks.arrived, stopped: walks.stopped, atOnce: walks.mostWalking, wrong, closest: round(closest) },
    drawn: { collisions: walks.collisions, closest: walks.closest === null ? null : round(walks.closest) },
    texturesMb: round(during.textures / 1024 / 1024),
    garbage: { ...collections, perFrameKb: round((usedAfter - usedBefore + freed) / 1024 / Math.max(1, during.scripts.count)) },
    idleFrames: idle,
  };
  return { ...result, checks: checksOf(result, scene, LIMITS[name], opts.strict) };
}

/** With its histogram as it is: that has whole tenths already. */
const rounded = ({ histogram, ...numbers }) => ({ ...Object.fromEntries(Object.entries(numbers).map(([name, n]) => [name, round(n)])), histogram });

/** What shows that the machine was busy with something else, or null on a quiet one. */
function disturbanceOf({ batches, planned }, { waitedShare }) {
  if (batches < (planned * 2) / 3) return 'the stand-in could not keep its own pace';
  if (waitedShare > WAITED_SHARE) return `the page waited for a processor in ${Math.round(waitedShare * 100)} % of its working time`;
  return null;
}

function checksOf({ frames, mainThread, walks, drawn, garbage, idleFrames }, scene, limits, strict) {
  const wrong = [
    ...walks.wrong,
    drawn.collisions > 0 && `two people were drawn on top of each other ${drawn.collisions} times`,
    walks.made !== walks.asked && `${walks.made} of ${walks.asked} walks were made`,
    walks.arrived + walks.stopped !== walks.made && `${walks.made - walks.arrived - walks.stopped} walks never ended`,
  ].filter(Boolean);
  const missed = [
    frames.fps < limits.fps && `${frames.fps} frames a second instead of ${limits.fps}`,
    limits.p99Ms && frames.p99 > limits.p99Ms && `1 % of the frames took over ${frames.p99} ms instead of ${limits.p99Ms}`,
    limits.taskMs && mainThread.maxJsMs > limits.taskMs && `a task with JavaScript took ${mainThread.maxJsMs} ms, over ${limits.taskMs}`,
  ].filter(Boolean);
  return {
    walks: {
      counts: true,
      pass: wrong.length === 0,
      detail: wrong.join('; ') || `${walks.arrived} of ${walks.asked} walks arrived, ${walks.stopped} had to stop for a desk, nobody ever closer to anybody than ${walks.closest} tiles`,
    },
    idle: { counts: true, pass: idleFrames === 0, detail: `${idleFrames} frames in 2.5 s with nothing to do` },
    together: { counts: strict, pass: walks.atOnce === scene.walkers.length, detail: `${walks.atOnce} of ${scene.walkers.length} people walked at once` },
    frames: { counts: strict, pass: missed.length === 0, detail: missed.join('; ') || `${frames.fps} frames a second, 99 % of them within ${frames.p99} ms` },
    garbage: { counts: strict, pass: garbage.perFrameKb <= limits.garbageKb, detail: `${garbage.perFrameKb} KB a frame, at most ${limits.garbageKb}` },
  };
}

/** Leaves the floor and comes back, again and again. */
async function visit(browser, strict) {
  const { cdp, page } = browser;
  const goTo = async (route, there) => {
    await evaluate(cdp, page, `void (location.hash = ${JSON.stringify(route)})`);
    await waitFor(route, () => evaluate(cdp, page, there), 30_000);
    await sleep(300);
  };
  const visits = [];
  for (let i = 0; i < VISITS; i++) {
    await goTo('#/board', `!globalThis.__officeFloor && !!document.querySelector('main h1') && !document.querySelector('[aria-busy="true"]')`);
    const away = await heldBy(browser);
    await goTo('#/office', READY);
    const initMs = round(await evaluate(cdp, page, INIT));
    visits.push({ away, here: await heldBy(browser), initMs });
  }
  // The first visit also loads what later ones find there.
  const [, second] = visits;
  const last = visits[visits.length - 1];
  const kinds = ['contexts', 'textures', 'buffers', 'canvases', 'listeners'];
  const grown = kinds.filter((kind) => last.away[kind] > second.away[kind] || last.here[kind] > second.here[kind]);
  const pass = !grown.length && last.away.contexts === 0 && last.here.contexts === 1;
  const slowest = Math.max(...visits.map((v) => v.initMs));
  return {
    visits,
    checks: {
      init: { counts: strict, pass: slowest < INIT_MS, detail: `the canvas was there within ${slowest} ms on every one of ${VISITS} visits` },
      leaks: {
        counts: true,
        pass,
        detail: `${last.away.contexts} graphics contexts away from the floor and ${last.here.contexts} on it after ${VISITS} visits, ${grown.length ? `more ${grown.join(', ')} each time` : 'nothing grew'} (heap ${last.here.heapKb - second.here.heapKb >= 0 ? '+' : ''}${last.here.heapKb - second.here.heapKb} KB in ${VISITS - 2} visits)`,
      },
    },
  };
}

// The run ----------------------------------------------------------------------------------------

async function main(opts) {
  const cleanups = [];
  const report = { tc: 'TC-UI-02', at: new Date().toISOString(), options: { ...opts, out: undefined }, scenes: [], checks: {}, pass: false };
  try {
    const swept = await sweepOldRuns(PREFIX);
    if (swept.length) report.swept = swept;
    const load = await typeScript(cleanups);
    const { startStandIn } = await load('e2e/support/standin.ts');
    const stress = await load('e2e/support/stress.ts');
    const now = Date.now();
    const scenes = Object.entries(stress.stressScenes(now)).filter(([name]) => !opts.scene || opts.scene === name);

    const origin = await serveApp({ dev: opts.dev, minify: true, prefix: PREFIX }, cleanups);
    report.build = opts.dev ? 'vite dev server' : 'production build';
    // Without a graphics card there is still WebGL then, and a page is gone once one has left it.
    const args = ['--enable-unsafe-swiftshader', '--disable-back-forward-cache'];
    const { cdp, name } = await openBrowser({ browser: opts.browser, headful: opts.headful, prefix: PREFIX, args }, cleanups);
    report.browser = name;
    report.console = [];
    const thrown = [];
    const page = await openPage(cdp, report.console, thrown);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: opts.density, mobile: false }, page);
    report.graphics = await evaluate(cdp, page, GRAPHICS);
    const browser = { cdp, page, origin };

    for (const [scene, what] of scenes) {
      const office = await startStandIn(what.office, now);
      cleanups.push(() => office.stop());
      report.scenes.push(await runScene(browser, office, scene, what, stress, opts));
    }
    await press(browser, 'iso');
    await press(browser, 'day');
    const { visits, checks: found } = await visit(browser, opts.strict);
    report.visits = visits;
    report.checks = { ...found, exceptions: { counts: true, ...exceptionsCheck(thrown) } };

    const checks = [...report.scenes.flatMap((scene) => Object.values(scene.checks)), ...Object.values(report.checks)];
    report.pass = checks.every((c) => c.pass || !c.counts);
    // What a machine without a graphics card, or one that is busy, cannot do.
    const speed = ({ checks: { together, frames } }) => [together, frames];
    const slow = report.scenes.filter((scene) => opts.strict && !speed(scene).every((c) => c.pass));
    const rest = checks.every((c) => c.pass || c === found.init || slow.some((scene) => speed(scene).includes(c)));
    if (slow.length && rest) {
      if (!report.graphics || SOFTWARE.test(report.graphics)) report.inconclusive = 'the browser draws without a graphics card, so the frame rates say nothing about the floor; run it on real hardware';
      else if (slow.every((scene) => scene.disturbed)) report.inconclusive = `${slow[0].disturbed}, so the machine was busy with something else and the frame rates prove nothing; run it again on a quiet machine`;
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
  const verdict = (name, c) => line(c.pass ? 'PASS' : c.counts ? 'FAIL' : 'NOTE', `${name}: ${c.detail}`);
  console.log(`TC-UI-02: the office floor under load${report.browser ? ` (${report.browser}, ${report.graphics ?? 'no WebGL'})` : ''}`);
  for (const scene of report.scenes) {
    const { frames: f, pictures: p, scripts: s, mainThread: m, garbage: g } = scene;
    line(scene.scene, `${scene.title}, ${scene.seconds} s${scene.disturbed ? `; ${scene.disturbed}` : ''}`);
    line('', `frames: ${f.fps} a second; p50 ${f.p50} ms, p95 ${f.p95} ms, p99 ${f.p99} ms, longest ${f.max} ms; ${f.dropped} of ${f.count + f.dropped} dropped`);
    line('', `browser: ${p.fps} pictures a second; p50 ${p.p50} ms, p95 ${p.p95} ms, p99 ${p.p99} ms, longest ${p.max} ms; ${p.dropped} dropped`);
    line('', `script in a frame: p50 ${s.p50} ms, p99 ${s.p99} ms, longest ${s.max} ms; longest task with JavaScript ${m.maxJsMs} ms, ${Math.round(m.busyShare * 100)} % busy`);
    line('', `canvas after ${scene.initMs} ms; ${scene.texturesMb} MB of baked pictures; garbage collected ${g.count} times in at most ${g.longestMs} ms`);
    for (const t of m.overLimit) line('', `  ${t.ms} ms at +${t.atMs} ms${t.js ? '' : ' (no JavaScript)'}: ${t.inside.join(' · ')}`);
    for (const [name, c] of Object.entries(scene.checks)) verdict(name, c);
  }
  for (const [name, c] of Object.entries(report.checks)) verdict(name, c);
  for (const text of report.console ?? []) line('console', text);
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
