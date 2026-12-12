#!/usr/bin/env node
// Prints the failed test files of a run log, one per line, for the pre-PR gate's resume. Exit 0 only when the set is
// certain; exit 1 (reason on stderr) means "rerun everything".
//   node scripts/lib/failed-files.mjs <log>           failed files, one per line
//   node scripts/lib/failed-files.mjs --rerun <log> <configured command>   the runner's own rerun command (exit 1 when there is none or it is refused)
// A runner may end a red log with "Failed files: <group> <file>..." (each an existing test file, group not a test file) and "Rerun: <ready command>"; only the last 20
// lines are read, one such line each, no control character, at most 4096 bytes; anything else is warned about on
// stderr and ignored, so the report shapes below decide. The Rerun line is used only with a valid Failed files line and
// only when it starts with the configured command of the check (the third argument of --rerun) and adds plain words.
// Two report shapes are read: a file summary (" FAIL  <file> > test" lines, one "Test Files  N failed | M passed (T)"
// line) and a list report ("Running N tests using W workers", a "  N failed" count followed by its entries). Exactly one
// shape must read the log as certain; a log neither reads, or both, is uncertain.
// style-gate:edge process entry point: reads the log and sets the exit code
import { readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";

const SAFE_PATH = /^[A-Za-z0-9._][A-Za-z0-9._/-]*\.(?:test|spec)\.[cm]?[jt]sx?$/;
const refuse = (reason) => ({ ok: false, reason });

// certainFiles(named, failedCount, isFile): the distinct named files, when each is a test file of this tree and their
// number equals the runner's own count of failed files.
export const certainFiles = (named, failedCount, isFile) => {
  const files = [...new Set(named)];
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

// failedFiles(log, isFile): the one shape that reads the log as certain, else a refusal naming both reasons.
export const failedFiles = (log, isFile) => {
  const results = [fileSummaryFiles(log, isFile), listReportFiles(log, isFile)];
  const ok = results.filter((r) => r.ok);
  if (ok.length === 1) return ok[0];
  return refuse(ok.length > 1 ? "the log reads as both report shapes" : results.map((r) => r.reason).join("; "));
};

const TAIL_LINES = 20;
const MAX_LINE = 4096;
const GROUP_NAME = /^[A-Za-z0-9._-]+$/;

// runnerLine(log, prefix): { ok: true, value } for exactly one clean "<prefix> ..." line in the tail, else a refusal whose reason is "" when the line is absent.
export const runnerLine = (log, prefix) => {
  const found = log.split(/\r?\n/).slice(-TAIL_LINES).filter((l) => l.startsWith(prefix));
  if (found.length === 0) return refuse("");
  if (found.length > 1) return refuse("more than one " + prefix.trim() + " line");
  const value = found[0].slice(prefix.length);
  if (value.trim() === "" || Buffer.byteLength(found[0]) > MAX_LINE || /[\u0000-\u001f\u007f]/.test(value)) return refuse("a " + prefix.trim() + " line is empty, over " + MAX_LINE + " bytes or holds a control character");
  return { ok: true, value };
};

// Plain words only after the check's own command: no shell operator, quote, substitution or escape from the log.
const SHELL_META = /[;&|<>`$(){}\\"'*?~#!]/;

// rerunCommand(log, configured): the log's "Rerun:" line, only when it is the check's own command (the configured one, on a word
// boundary, plus plain words) and a valid "Failed files:" line also names the failed set; anything else is a refusal with a reason.
export const rerunCommand = (log, configured, isFile) => {
  const line = runnerLine(log, "Rerun: ");
  if (!line.ok) return line;
  const rest = typeof configured === "string" && configured !== "" && line.value.startsWith(configured) ? line.value.slice(configured.length) : null;
  if (rest === null || (rest !== "" && !rest.startsWith(" ")) || SHELL_META.test(rest)) return refuse("it is not the configured command of this check followed by plain words (printed for information: " + line.value + ")");
  const declared = declaredFiles(log, isFile);
  if (!declared.ok) return refuse("no valid Failed files line, so the failed set is uncertain and the whole check reruns (printed for information: " + line.value + ")");
  return line;
};

// declaredFiles(log, isFile): the files of a "Failed files: <group> <file>..." line, each an existing test file of this tree. The group
// is one token that is not itself a test file path, so a line without a group (its first file taken as the group) is refused.
export const declaredFiles = (log, isFile) => {
  const line = runnerLine(log, "Failed files: ");
  if (!line.ok) return line;
  const [group, ...files] = line.value.split(" ");
  if (!GROUP_NAME.test(group ?? "") || SAFE_PATH.test(group) || files.length === 0) return refuse("a Failed files line is not '<group> <file>...' (the group is one token that is not a test file)");
  return certainFiles(files, new Set(files).size, isFile);
};

const isFile = (p) => {
  try {
    return statSync(p).isFile();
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

const main = (args) => {
  const rerun = args[0] === "--rerun";
  const read = readLog(rerun ? args[1] : args[0]);
  if (!read.ok) {
    console.error("failed-files: " + read.reason);
    return 1;
  }
  if (rerun) {
    const cmd = rerunCommand(read.text, args[2], isFile);
    warnUnlessAbsent(cmd, "Rerun");
    if (cmd.ok) console.log(cmd.value);
    return cmd.ok ? 0 : 1;
  }
  const declared = declaredFiles(read.text, isFile);
  warnUnlessAbsent(declared, "Failed files");
  const result = declared.ok ? declared : failedFiles(read.text, isFile);
  if (!result.ok) {
    console.error("failed-files: " + result.reason);
    return 1;
  }
  console.log(result.files.join("\n"));
  return 0;
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exitCode = main(process.argv.slice(2));
