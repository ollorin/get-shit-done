'use strict';
// When two plans that both add migrations may run together: different phases, declared `db_objects` with no object in common,
// and no shared migration version. Everything that cannot be read or compared is a refusal. Pure; plan-overlap.js is the only caller.

const isMigration = (f) => f.split('/').includes('migrations');

const PHASE = /^\d+[a-z]?(?:\.\d+)*$/;
const PLAN_NAME = /^([^-]+)-\d+[a-z]?(?:-PLAN\.md)?$/i; // `1.10-03-PLAN.md` or the bare id `1.10-03`
const phaseKey = (s) => { const p = s.toLowerCase().split('.').map((x) => x.replace(/^0+(?=\d)/, '')).join('.'); return PHASE.test(p) ? p : null; };
// Phase of a plan, or null when unreadable or when frontmatter and file name disagree. YAML reads an unquoted 1.10 as the number 1.1: the file name decides.
function phaseOf(value, name) {
  const m = String(name || '').match(PLAN_NAME);
  const fromName = m && phaseKey(m[1]);
  if (value === undefined || value === null) return fromName || null;
  if (fromName && typeof value === 'number' && Number(fromName) === value) return fromName;
  if (!fromName && typeof value === 'number' && !Number.isInteger(value)) return null;
  const own = phaseKey(String(value).trim().split('-')[0]);
  return fromName && fromName !== own ? null : own;
}

const NAME = /^[\p{L}_][\p{L}\p{N}_$-]*\.[\p{L}_][\p{L}\p{N}_$-]*$/u;
const HOW = 'a flat list of the schema-qualified objects the plan creates, alters, replaces or drops, tables with changed triggers, policies or grants included (`- public.orders`)';
// { objects } or { error }: lower case, without quotes and without a function's argument list.
function dbObjectsOf(v) {
  if (v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)) return { error: ` has no db_objects; add ${HOW}` };
  if (!Array.isArray(v) || v.some((o) => typeof o !== 'string' || o.trim() === '')) return { error: `: db_objects must be a flat list of strings; write ${HOW}` };
  const parsed = v.map((raw) => ({ raw, name: raw.trim().replace(/^([^()]*)\(.*\)$/s, '$1').replace(/["'`]/g, '').trim().normalize('NFC').toLowerCase() }));
  const wild = parsed.find((o) => /[*?%]/.test(o.name));
  if (wild) return { error: `: db_objects entry "${wild.raw}" is schema-wide or a pattern; name each object, or the plan runs alone among plans with migrations` };
  const bad = parsed.find((o) => !NAME.test(o.name));
  return bad ? { error: `: db_objects entry "${bad.raw}" is not one schema.name; write ${HOW}, one entry per line` } : { objects: parsed.map((o) => o.name) };
}

// Leading version of a path segment: `0007_a.sql`, `V7__a.sql`, `ROLLBACK_7_a.sql` give 7; a dashed date (2025_01_01_120000_a) counts whole.
function versionOf(segment) {
  const m = segment.match(/^(?:(?:rollback|revert|undo|down)[_-]?|[vu])?((?:19|20)\d\d[-_]\d\d[-_]\d\d(?:[-_]\d+)?|\d+)/);
  return m ? m[1].replace(/[-_]/g, '').replace(/^0+(?=\d)/, '') : null;
}
// First segment below `migrations` that carries a version (`20250101_a/migration.sql` has it on the directory).
function migrationOf(file) {
  const below = file.split('/').slice(file.split('/').lastIndexOf('migrations') + 1);
  const version = below.map(versionOf).find((x) => x !== null) || null;
  return { file, version, directory: version === null && !(below[below.length - 1] || '').includes('.') };
}

function versionReasons(ma, mb) {
  return ma.flatMap((x) => mb.filter((y) => x.file !== y.file && x.version !== null && x.version === y.version)
    .map((y) => `both plans take migration version ${x.version} (${x.file}, ${y.file})`));
}

// Reasons why the migrations of plans `a` and `b` ({ id, phase, files, db_objects }) keep them apart; [] when they may run together.
function migrationReasons(a, b) {
  const [ma, mb] = [a, b].map((p) => p.files.filter(isMigration).map(migrationOf));
  if (ma.length === 0 || mb.length === 0) return [];
  if (a.phase && a.phase === b.phase) return ['both plans add migrations'];
  const plans = [{ p: a, files: ma }, { p: b, files: mb }].map((x) => ({ ...x, declared: dbObjectsOf(x.p.db_objects) }));
  const unreadable = plans.flatMap(({ p, files, declared }) => [
    ...(p.phase ? [] : [`both plans add migrations and the phase of plan ${p.id} cannot be read; its frontmatter \`phase\` must match its file name`]),
    ...files.filter((m) => m.directory).map((m) => `both plans add migrations and plan ${p.id} lists the directory ${m.file}; list the migration files`),
    ...(declared.error ? [`both plans add migrations and plan ${p.id}${declared.error}`] : []),
  ]);
  const [oa, ob] = plans.map((x) => x.declared.objects || []);
  return [...unreadable, ...versionReasons(ma, mb), ...oa.filter((o) => ob.includes(o)).map((o) => `both plans change database object ${o}`)];
}

module.exports = { phaseOf, migrationReasons };
