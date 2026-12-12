// The saved selection record of a run (run-selected-specs.mjs for UI specs, selection-cli.mjs for tests): one schema for both.
// With a groups config it also carries groups { needed, ungrouped } and added [{ file, added_by }] (groups.mjs).
import fs from 'node:fs';
import { capCuts } from './affected.mjs';
import { done, fail } from './result.mjs';

export const savedRecord = ({ record, selection, run, notRun, dropped, kept, head, digest }) => ({
  base: record.base,
  head,
  config: digest,
  selection: { full: selection.full, reason: selection.reason, buckets: selection.buckets, files: selection.files },
  paths: selection.paths ?? [],
  hubs: selection.hubs ?? [],
  cuts: capCuts(selection.cuts ?? []),
  why: selection.why,
  run, notRun, dropped,
  additions: record.additions,
  keeps: record.keeps,
  scope: record.scope ?? null,
  budget: kept.ok ? kept.value : { outcome: 'refused', error: kept.error },
  ...(selection.groups ? { groups: selection.groups, added: selection.added } : {}),
});

export function saveRecord(target, planned) {
  try { fs.writeFileSync(target, `${JSON.stringify(savedRecord(planned), null, 2)}\n`); return done(target); } catch { return fail(`saved record ${JSON.stringify(target)} not writable`); }
}
