// The review record of a selection and what runs from it (scripts/run-selected-specs.mjs, scripts/affected-tests.mjs).
// Failures are { ok: false, error } values; nothing here throws.
import { done, escapeRe, fail, isPlainObject, unique, unsafeAlways } from './result.mjs';

// The review record of a selection (scripts/run-selected-specs.mjs): one "base: <ref>" line, one "review: ok" or
// "review: add" line, and with "add" one or more "add: <candidate> # <reason>" lines; any "keep: <spec> # <changed path>:
// <behaviour>" lines (what a run above the budget needs, budget.mjs); at most one
// "scope: <path or * glob>... # D-NN" line (an owner decision, checked by ownerDecision, replaces the derived set). Its "why:" lines are
// read by why.mjs. Other
// lines are free text.
export function parseSelectionRecord(text) {
  const lines = text.split('\n').map((l) => l.trim());
  const values = (tag) => lines.filter((l) => l.startsWith(`${tag}:`)).map((l) => l.slice(tag.length + 1).trim());
  const [bases, reviews] = [values('base'), values('review')];
  if (bases.length !== 1 || !/^[^\s-][^\s]*$/.test(bases[0])) return fail('the record needs exactly one "base: <ref>" line');
  if (reviews.length !== 1 || !['ok', 'add'].includes(reviews[0])) return fail('the record needs exactly one "review: ok" or "review: add" line');
  const adds = values('add').map((v) => /^(\S+)\s+#\s*(\S.*)$/.exec(v));
  if (adds.some((m) => m === null)) return fail('every "add:" line needs "<candidate> # <reason>"');
  if ((reviews[0] === 'add') !== (adds.length > 0)) return fail('"review: add" needs add lines and "review: ok" allows none');
  const keeps = values('keep').map((v) => /^(\S+)\s+#\s*(\S+):\s+(\S.*)$/.exec(v));
  if (keeps.some((m) => m === null)) return fail('every "keep:" line needs "<spec> # <changed path>: <behaviour>"');
  const scopes = values('scope').map((v) => /^(\S.*?)\s+#\s*(D-(?:\d+|[a-z]\d[a-z0-9]{4}))$/.exec(v));
  if (scopes.length > 1 || scopes.some((m) => m === null)) return fail('at most one "scope: <path or glob>... # D-NN|D-xxxxxx" line');
  const patterns = scopes[0]?.[1].split(/\s+/) ?? [];
  if (patterns.some(unsafeAlways)) return fail('every scope pattern must be a repo-relative path');
  const additions = adds.map((m) => ({ file: m[1], reason: m[2] }));
  const kept = keeps.map((m) => ({ file: m[1], path: m[2], behaviour: m[3] }));
  return done(scopes.length === 0 ? { base: bases[0], additions, keeps: kept } : { base: bases[0], additions, keeps: kept, scope: { patterns, decision: scopes[0][2] } });
}

// A record's scope stands only on a decision the owner made: the ledger's row for the id (the rendered .planning/DECISIONS.md)
// is an active decision whose source starts with "owner" or the project's owner title (owner-chat, "<title>-answer", "<title> <date>").
// Any other source, a ruling included, is refused; so is a decision whose answer does not name the record (repo-relative)
// as a whole path ("x/rec.txt" is not named by "ax/rec.txt" or "x/rec.txt.bak").
export function ownerDecision(rows, id, record, title = 'owner') {
  const row = rows.findLast((r) => isPlainObject(r) && r.id === id);
  const owner = row?.kind === 'decision' && row.status === 'active' && new RegExp(`^(?:owner|${escapeRe(title)})(?:$|[-:\\s])`, 'i').test(String(row.source));
  const names = typeof record === 'string' && record !== '' && new RegExp(`(?<![\\w./-])${escapeRe(record)}(?![\\w./-])`).test(String(row?.answer));
  return owner && names ? done(id) : fail(`scope decision ${id} is not an active owner decision in the ledger naming ${record}`);
}

// "*" matches within one path segment; every pattern must match a candidate, so a typo cannot drop a spec unseen.
const globRe = (p) => new RegExp(`^${escapeRe(p).replace(/\\\*/g, '[^/]*')}$`);
function scopeFiles(scope, candidates) {
  if (!scope) return done(null);
  const matched = scope.patterns.map((p) => candidates.filter((c) => globRe(p).test(c)));
  const idle = scope.patterns.find((_, i) => matched[i].length === 0);
  return idle === undefined ? done(unique(matched.flat())) : fail(`scope pattern ${JSON.stringify(idle)} matches no candidate`);
}

// What runs: the selection (or the candidates a scope names instead) plus the review's additions, never every candidate
// (the whole suite runs only in the milestone gate). full: true (a harness or unmapped path with no bucket_files to widen
// to) runs the selection as it is. An empty run runs nothing: the caller must not start a UI command with no spec
// arguments, which would run every spec. A scope may also name candidates the diff did not select. dropped: the selected
// specs a scope does not run.
export function planRun({ selection, candidates, additions, scope = null }) {
  const unknown = additions.find((a) => !candidates.includes(a.file));
  if (unknown) return fail(`review addition ${JSON.stringify(unknown.file)} is not a known candidate`);
  const scoped = scopeFiles(scope, candidates);
  if (!scoped.ok) return scoped;
  const run = unique([...(scoped.value ?? selection.files), ...additions.map((a) => a.file)]);
  const dropped = selection.files.filter((f) => !run.includes(f));
  return done({ run, notRun: candidates.filter((c) => !run.includes(c) && !dropped.includes(c)), dropped, args: run });
}
