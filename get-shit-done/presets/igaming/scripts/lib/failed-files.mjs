#!/usr/bin/env node
// Prints the failed test files of a run log, one per line, for the pre-PR gate's resume. Exit 0 only when the set is
// certain; exit 1 (reason on stderr) means "rerun everything".
//   node scripts/lib/failed-files.mjs <log>           failed files, one per line
//   node scripts/lib/failed-files.mjs --rerun <log>   the log's "Rerun:" line, informational only (exit 1 when there is none or it is refused)
// A runner may end a red log with "Failed files: <group> <file>..." (each an existing test file, group not a test file) and "Rerun: <command>"; only the last 20
// lines are read, one such line each, no control character, at most 4096 bytes; anything else is warned about on stderr and ignored.
// The Rerun line is never executed. A Failed files line is a hint checked against the parser: used only when it names every file the parser
// reads as failed (it may add files); where no parser reads the log it is advisory and the whole check reruns.
// Three report shapes are read: a file summary (" FAIL  <file> > test" lines, one "Test Files  N failed | M passed (T)"
// line), a list report ("Running N tests using W workers", a "  N failed" count followed by its entries) and a failures-block report
// (one " FAILURES " block, one "FAILED | N passed | M failed" line; the runner prints paths relative to its working directory,
// so they name files of this tree only when it runs from the repository root). Exactly one shape must read the log as
// certain; a log none reads, or more than one, is uncertain.
// style-gate:edge process entry point: reads the log and sets the exit code
import { readFileSync, realpathSync, statSync } from "node:fs";
import { sep } from "node:path";
import { pathToFileURL } from "node:url";

const SAFE_PATH = /^[A-Za-z0-9._][A-Za-z0-9._/-]*[._](?:test|spec)\.[cm]?[jt]sx?$/;
const refuse = (reason) => ({ ok: false, reason });

// certainFiles(named, failedCount, isFile): the distinct named files, when each is a test file of this tree and their
// number equals the runner's own count of failed files.
export const certainFiles = (named, failedCount, isFile) => {
  const files = [...new Set(named)];
  if (files.length === 0) return refuse("no failed file named");
  if (files.some((f) => !SAFE_PATH.test(f) || f.split("/").includes("..") || !isFile(f))) return refuse("a failure names no test file of this tree");
  if (files.length !== failedCount) return refuse("failures name " + files.length + " files, summary says " + failedCount);
  return { ok: true, files };
};

const FAIL_LINE = /^ FAIL {2}(?:\|[^|]+\| )?(\S+)(?: |$)/;
const SUMMARY = /^\s*Test Files {2}(.+) \((\d+)\)\s*$/;
// Failures that no test file owns: rerunning only the failed files could hide them.
const RUN_LEVEL = [/Unhandled (?:Error|Rejection)/, /^\s*Errors\s+\d+ error/, /coverage threshold|ERROR: Coverage/i, /close timed out/];

const summaryOf = (lines) => {
  const found = lines.map((l) => SUMMARY.exec(l)).filter(Boolean);
  if (found.length !== 1) return refuse("expected one 'Test Files' summary line, found " + found.length);
  const parts = found[0][1].split(" | ").map((p) => /^(\d+) (\w+)$/.exec(p.trim()));
  if (parts.some((p) => !p)) return refuse("unparseable 'Test Files' summary");
  const sum = parts.reduce((n, p) => n + Number(p[1]), 0);
  if (sum !== Number(found[0][2])) return refuse("summary counts do not add up (bail or aborted run)");
  const failed = parts.find((p) => p[2] === "failed");
  return failed ? { ok: true, failed: Number(failed[1]) } : refuse("summary names no failed file");
};

// fileSummaryFiles(log, isFile) -> { ok: true, files } | { ok: false, reason }
export const fileSummaryFiles = (log, isFile) => {
  const lines = log.split(/\r?\n/);
  const runLevel = RUN_LEVEL.find((re) => lines.some((l) => re.test(l)));
  if (runLevel) return refuse("run-level failure: " + runLevel);
  const summary = summaryOf(lines);
  if (!summary.ok) return summary;
  const named = lines.map((l) => FAIL_LINE.exec(l)).filter(Boolean).map((m) => m[1]);
  return certainFiles(named, summary.failed, isFile);
};

const RUNNING = /^Running (\d+) tests? using \d+ workers?/;
const COUNT = /^ {2}(\d+) (failed|interrupted|flaky|skipped|did not run|passed)(?: \(.+\))?$/;
const ENTRY = /^ {4}(?:\[[^\]]+\] › )?(\S+?):\d+:\d+ › /;
// Tests the summary counts but names no file for, and failures outside any test: a partial rerun could hide them.
// "did not run" is accepted: on a run that exits 1 those tests sit in a file that also has a failed test (serial mode).
const UNCERTAIN = new Set(["interrupted"]);
const FATAL = /errors? (?:was|were) not a part of any test/;

const countsOf = (lines) => {
  const found = lines.flatMap((l, i) => {
    const m = COUNT.exec(l);
    return m ? [{ kind: m[2], n: Number(m[1]), at: i }] : [];
  });
  if (new Set(found.map((c) => c.kind)).size !== found.length) return refuse("a summary count appears twice");
  const bad = found.find((c) => UNCERTAIN.has(c.kind));
  return bad ? refuse("summary has '" + bad.kind + "' tests") : { ok: true, counts: found };
};

// listReportFiles(log, isFile) -> { ok: true, files } | { ok: false, reason }. Whole files rerun: a serial test may
// need the earlier ones.
export const listReportFiles = (log, isFile) => {
  const lines = log.split(/\r?\n/);
  if (lines.some((l) => FATAL.test(l))) return refuse("run-level failure outside any test");
  const running = lines.map((l) => RUNNING.exec(l)).filter(Boolean);
  if (running.length !== 1) return refuse("expected one 'Running N tests' line, found " + running.length);
  const summary = countsOf(lines);
  if (!summary.ok) return summary;
  if (summary.counts.reduce((n, c) => n + c.n, 0) !== Number(running[0][1])) return refuse("summary counts do not add up to the tests run");
  const failed = summary.counts.find((c) => c.kind === "failed");
  if (!failed) return refuse("summary names no failed test");
  const block = lines.slice(failed.at + 1, failed.at + 2 + failed.n).map((l) => ENTRY.exec(l));
  if (block.length !== failed.n + 1 || block.slice(0, -1).some((m) => !m) || block.at(-1)) return refuse("failed tests listed do not match the failed count");
  const named = block.slice(0, -1).map((m) => m[1]);
  return certainFiles(named, new Set(named).size, isFile);
};

const ANSI = /\x1b\[[0-9;]*m/g;
const BLOCK_SUMMARY = /^FAILED \| \d+ passed(?: \([^)]*\))? \| (\d+) failed\b/;
const BLOCK_ENTRY = [/^.* => (?:\.\/)?(\S+?):\d+:\d+$/, /^(?:\.\/)?(\S+) \(uncaught error\)$/];

// blockReportFiles(log, isFile) -> { ok: true, files } | { ok: false, reason }. The FAILURES block lists one entry per
// failed test (a failed step under its test; a file that failed to load as "(uncaught error)").
export const blockReportFiles = (log, isFile) => {
  const lines = log.replace(ANSI, "").split(/\r?\n/);
  const summary = lines.map((l) => BLOCK_SUMMARY.exec(l)).filter(Boolean);
  if (summary.length !== 1) return refuse("expected one FAILED summary line, found " + summary.length);
  const heads = lines.flatMap((l, i) => (l === " FAILURES " ? [i] : []));
  if (heads.length !== 1) return refuse("expected one FAILURES block, found " + heads.length);
  const after = lines.slice(heads[0] + 1);
  const body = after[0] === "" ? after.slice(1) : after;
  const end = body.indexOf("");
  const named = (end === -1 ? body : body.slice(0, end)).map((l) => BLOCK_ENTRY.map((re) => re.exec(l)).find(Boolean)?.[1]);
  if (named.some((f) => f === undefined)) return refuse("a FAILURES entry names no file");
  if (named.length !== Number(summary[0][1])) return refuse("FAILURES lists " + named.length + " tests, summary says " + summary[0][1]);
  return certainFiles(named, new Set(named).size, isFile);
};

// failedFiles(log, isFile): the one shape that reads the log as certain, else a refusal naming every reason.
export const failedFiles = (log, isFile) => {
  const results = [fileSummaryFiles(log, isFile), listReportFiles(log, isFile), blockReportFiles(log, isFile)];
  const ok = results.filter((r) => r.ok);
  if (ok.length === 1) return ok[0];
  return refuse(ok.length > 1 ? "the log reads as more than one report shape" : results.map((r) => r.reason).join("; "));
};

const TAIL_LINES = 20;
const MAX_LINE = 4096;
const GROUP_NAME = /^[A-Za-z0-9._][A-Za-z0-9._-]*$/;

// runnerLine(log, prefix): { ok: true, value } for exactly one clean "<prefix> ..." line in the tail, else a refusal whose reason is "" when the line is absent.
export const runnerLine = (log, prefix) => {
  const found = log.split(/\r?\n/).slice(-TAIL_LINES).filter((l) => l.startsWith(prefix));
  if (found.length === 0) return refuse("");
  if (found.length > 1) return refuse("more than one " + prefix.trim() + " line");
  const value = found[0].slice(prefix.length);
  if (value.trim() === "" || Buffer.byteLength(found[0]) > MAX_LINE || /[\u0000-\u001f\u007f]/.test(value)) return refuse("a " + prefix.trim() + " line is empty, over " + MAX_LINE + " bytes or holds a control character");
  return { ok: true, value };
};

// rerunHint(log): the log's "Rerun:" line, for a human to read. Nothing executes it: the gate builds its own resume command.
export const rerunHint = (log) => runnerLine(log, "Rerun: ");

// declaredFiles(log, isFile): the files of a "Failed files: <group> <file>..." line, each an existing test file of this tree. The group
// is one token that is not a test file path and does not start with "-", so a line without a group (its first file taken as the group) is refused.
export const declaredFiles = (log, isFile) => {
  const line = runnerLine(log, "Failed files: ");
  if (!line.ok) return line;
  const [group, ...files] = line.value.split(" ");
  if (!GROUP_NAME.test(group ?? "") || SAFE_PATH.test(group) || files.length === 0) return refuse("a Failed files line is not '<group> <file>...' (the group is one token that is not a test file)");
  return certainFiles(files, new Set(files).size, isFile);
};

// A test file of this tree: a regular file whose real path (a symlink or a linked directory followed) stays inside the working directory.
const isFile = (p) => {
  try {
    return statSync(p).isFile() && realpathSync(p).startsWith(realpathSync(".") + sep);
  } catch {
    return false;
  }
};

const readLog = (file) => {
  try {
    return { ok: true, text: readFileSync(file, "utf8") };
  } catch {
    return refuse("cannot read the log");
  }
};

const warnUnlessAbsent = (result, what) => {
  if (!result.ok && result.reason !== "") console.error("failed-files: ignoring " + what + " line: " + result.reason);
};

// resolveFailed(log, isFile): the failed set a rerun may use. A parser's certain set is the floor: a "Failed files" line is used only when
// it names every file the parser reads (it may add files, never drop one). With no parser reading the log the line is advisory: the whole check reruns.
export const resolveFailed = (log, isFile) => {
  const parsed = failedFiles(log, isFile);
  const declared = declaredFiles(log, isFile);
  const warnings = declared.ok || declared.reason === "" ? [] : ["ignoring Failed files line: " + declared.reason];
  if (!parsed.ok) {
    const note = declared.ok ? ["a Failed files line (" + declared.files.join(" ") + ") is advisory only: no parser reads this log, so the whole check reruns"] : [];
    return { ok: false, reason: parsed.reason, warnings: [...warnings, ...note] };
  }
  if (!declared.ok) return { ...parsed, warnings };
  const named = new Set(declared.files);
  if (!parsed.files.every((f) => named.has(f))) return { ...parsed, warnings: [...warnings, "ignoring Failed files line: it leaves out a file the parser reads as failed"] };
  return { ...declared, warnings };
};

const main = (args) => {
  const hint = args[0] === "--rerun";
  const read = readLog(hint ? args[1] : args[0]);
  if (!read.ok) {
    console.error("failed-files: " + read.reason);
    return 1;
  }
  if (hint) {
    const line = rerunHint(read.text);
    warnUnlessAbsent(line, "Rerun");
    if (line.ok) console.log(line.value);
    return line.ok ? 0 : 1;
  }
  const result = resolveFailed(read.text, isFile);
  for (const w of result.warnings) console.error("failed-files: " + w);
  if (!result.ok) {
    console.error("failed-files: " + result.reason);
    return 1;
  }
  console.log(result.files.join("\n"));
  return 0;
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exitCode = main(process.argv.slice(2));
