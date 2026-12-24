// Time per UI test, per file and in total, read from the output a UI run already prints (scripts/run-selected-specs.mjs).
// Two outputs are read: the "list" report of the browser runner ("Running N tests using W workers", one line per test) and the JSON event lines
// (testStart, testDone) of a native test command run with --machine. Any other output, a
// malformed one included, is "not read" in one line; nothing here throws or judges the run.
import { isPlainObject } from './result.mjs';

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const UNIT_MS = Object.freeze({ ms: 1, s: 1000, m: 60000, h: 3600000 });
const LISTED = /^\s*(?:✓|✘|ok|x)\s+\d+ (?:\[[^\]]+\] › )?(.+?):\d+:\d+ › (.*) \((\d+(?:\.\d+)?)(ms|s|m|h)\)$/;

function listTimes(lines) {
  return lines.flatMap((l) => {
    const m = LISTED.exec(l);
    return m ? [{ file: m[1], name: m[2], ms: Number(m[3]) * UNIT_MS[m[4]] }] : [];
  });
}

const parseEvent = (line) => {
  if (!line.startsWith('{')) return [];
  try { const e = JSON.parse(line); return isPlainObject(e) ? [e] : []; } catch { return []; }
};

// A hidden test is the runner's own work (loading a file, setUpAll), a skipped one did not run: neither is a test's time.
function machineTimes(lines, root) {
  const events = lines.flatMap(parseEvent);
  const of = (type, key) => events.filter((e) => e.type === type && (key === undefined || isPlainObject(e[key])));
  const suites = new Map(of('suite', 'suite').map((e) => [e.suite.id, e.suite.path]));
  const starts = new Map(of('testStart', 'test').map((e) => [e.test.id, e]));
  return of('testDone').filter((e) => e.hidden !== true && e.skipped !== true).flatMap((e) => {
    const start = starts.get(e.testID);
    const file = suites.get(start?.test.suiteID);
    const ms = e.time - start?.time;
    return typeof file === 'string' && Number.isFinite(ms) && ms >= 0 ? [{ file: file.startsWith(`${root}/`) ? file.slice(root.length + 1) : file, name: String(start.test.name), ms }] : [];
  });
}

const READERS = Object.freeze([{ read: listTimes, slowSeconds: 30 }, { read: machineTimes, slowSeconds: 60 }]);
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
const sum = (tests) => tests.reduce((n, t) => n + t.ms, 0);

function report(tests, slowSeconds) {
  const files = [...new Set(tests.map((t) => t.file))].map((file) => {
    const own = tests.filter((t) => t.file === file);
    return { file, ms: sum(own), count: own.length };
  }).sort((a, b) => b.ms - a.ms);
  const slow = tests.filter((t) => t.ms > slowSeconds * 1000).sort((a, b) => b.ms - a.ms);
  return [
    `UI TIME ${seconds(sum(tests))} in ${tests.length} test run(s) of ${files.length} file(s), without load and build time:`,
    ...files.map((f) => `  ${seconds(f.ms)} ${f.file} (${f.count})`),
    `SLOW ${slow.length} over ${slowSeconds} s${slow.length > 0 ? ' (each needs a stated reason)' : ''}:`,
    ...slow.map((t) => `  ${seconds(t.ms)} ${t.file} › ${t.name}`),
  ];
}

// A "Failed files:" or "Rerun:" line counts only in the last 20 lines of a log (failed-files.mjs): beside one the report is one line.
const CONTRACT = /^(?:Failed files|Rerun): /;

// output: the run's standard output; slowSeconds: the project's limit, else the default of the output's kind (30 web, 60 native).
export function timeReport(output, { slowSeconds, root }) {
  const lines = output.replace(ANSI, '').split(/\r?\n/);
  const found = READERS.map((r) => ({ tests: r.read(lines, root), slowSeconds: slowSeconds ?? r.slowSeconds })).find((r) => r.tests.length > 0);
  if (!found) return 'UI TIME not read: the output is no "list" report of the browser runner and no --machine event lines (testStart, testDone)';
  return report(found.tests, found.slowSeconds).join(lines.slice(-20).some((l) => CONTRACT.test(l)) ? ' | ' : '\n');
}
