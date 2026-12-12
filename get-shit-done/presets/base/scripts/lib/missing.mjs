// A deleted, renamed (its old path), unreadable or invalid test or helper file (test_support) the diff or the tree names: its
// coverage is not dropped. It widens to the groups and bucket_files buckets its path falls in; one in neither widens to the whole suite.
// Pure: paths and the config in, the widening out. The run list never holds the missing file itself (affected.mjs removes it).
import { unique } from './result.mjs';

const label = (path, how) => `missing test or helper file ${path}: ${how}`;

export function widenMissing({ missing, config, known }) {
  const groups = config.groups ? [...config.groups] : [];
  const placed = missing.map((path) => ({
    path,
    groups: groups.filter(([, res]) => res.some((re) => re.test(path))).map(([name]) => name),
    buckets: config.bucketFiles ? [...config.bucketFiles].filter(([, re]) => re.test(path)).map(([name]) => name) : [],
  }));
  const homeless = placed.find((p) => p.groups.length === 0 && p.buckets.length === 0);
  const inGroup = (f) => placed.some((p) => p.groups.some((n) => config.groups.get(n).some((re) => re.test(f))));
  return {
    whole: homeless === undefined ? null : label(homeless.path, 'in no group or bucket, so the whole suite'),
    files: config.groups ? [...known].filter(inGroup) : [],
    buckets: unique(placed.flatMap((p) => p.buckets)),
    why: placed.map((p) => label(p.path, `widened to ${[...p.groups.map((n) => `group ${n}`), ...p.buckets.map((n) => `bucket ${n}`)].join(', ') || 'nothing'}`)),
  };
}
