// The settings of stack.ui_tests and the "why:" lines of a selection record (scripts/run-selected-specs.mjs):
//   why: <spec> [<spec>...] # new | changed | opens <changed path>
// One reason per spec of a "scope:" line. A spec is any path without a space, in any language.
// Failures are { ok: false, error } values; nothing here throws.
import { done, fail, isPlainObject } from './result.mjs';

// stack.ui_tests: { require_why?: boolean, slow_test_seconds?: number > 0 }; an absent key is the project's old behaviour.
export function parseUiTests(raw = {}) {
  const { require_why: requireWhy = false, slow_test_seconds: slowSeconds } = isPlainObject(raw) ? raw : {};
  const ok = isPlainObject(raw) && typeof requireWhy === 'boolean' && (slowSeconds === undefined || (Number.isFinite(slowSeconds) && slowSeconds > 0));
  return ok ? done({ requireWhy, slowSeconds }) : fail('stack.ui_tests must be { require_why?: boolean, slow_test_seconds?: number above 0 }');
}

const LINE = /^(\S+(?:\s+\S+)*?)\s+#\s*(\S.*)$/;
const REASON = /^(?:(new|changed)|opens\s+(\S+))$/;

function parseLine(value) {
  const line = LINE.exec(value);
  const reason = line && REASON.exec(line[2]);
  if (!reason) return { problem: `"why: ${value}" is not "why: <spec> [<spec>...] # new | changed | opens <changed path>"` };
  return { specs: line[1].split(/\s+/), own: reason[1], opens: reason[2] };
}

function untrue({ specs, own, opens }, changed) {
  if (opens !== undefined) return changed.includes(opens) ? [] : [`why reason "opens ${opens}" names a path the diff did not change`];
  return specs.filter((s) => !changed.includes(s)).map((s) => `why reason "${own}" of ${s} is untrue: the diff did not touch that file`);
}

// scoped: the specs a scope line runs; changed: the diff's paths. The value is a list of problems, empty when every reason stands.
export function whyProblems(text, { scoped, changed }) {
  const values = text.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('why:')).map((l) => l.slice('why:'.length).trim());
  const lines = values.map(parseLine);
  const good = lines.filter((l) => l.problem === undefined);
  const explained = new Set(good.flatMap((l) => l.specs));
  const missing = scoped.filter((s) => !explained.has(s));
  return [
    ...lines.flatMap((l) => l.problem ?? []),
    ...good.flatMap((l) => untrue(l, changed)),
    ...(missing.length > 0 ? [`${missing.length} spec(s) of the scope line have no "why:" line: ${missing.join(', ')}`] : []),
  ];
}
