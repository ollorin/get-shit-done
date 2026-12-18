'use strict';
const fs = require('fs'); const path = require('path'); const os = require('os');
const { execFileSync } = require('child_process');
const root = process.argv[2];
const { makeProject, gsd } = require(path.join(root, 'tests/helpers/roadmap-fixture.js'));
const git = (d, ...a) => execFileSync('git', a, { cwd: d, encoding: 'utf-8' }).trim();
const INDEP = [{ n: '1', name: 'one' }, { n: '2', name: 'two' }];
function shared(cfg, upstream) {
  const base = makeProject(INDEP, { parallel: { max_phases: 1 }, ...cfg });
  gsd(base, ['roadmap', 'next']); git(base, 'add', '-A'); git(base, 'commit', '-q', '-m', 'state');
  const remote = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'r69-')), 'r.git');
  execFileSync('git', ['init', '-q', '--bare', remote]);
  git(base, 'remote', 'add', 'origin', remote);
  git(base, 'push', '-q', '-u', 'origin', 'HEAD');
  if (!upstream) git(base, 'checkout', '-q', '-b', 'v1.0-run');
  return { base, remote };
}
// P1: commit_docs false with upstream
{ const { base, remote } = shared({ commit_docs: false }, true);
  const r = gsd(base, ['roadmap', 'next', '--start']);
  const remoteKv = git(remote, 'show', 'HEAD:.planning/state/kv.jsonl');
  console.log('P1 claim:', JSON.stringify(r.json.claim), 'remote has claim:1 =', /claim:1/.test(remoteKv)); }
// P2: run branch created with checkout -b (as execute-roadmap branch_guard does), remote exists
{ const { base, remote } = shared({}, false);
  const r = gsd(base, ['roadmap', 'next', '--start']);
  console.log('P2 claim:', JSON.stringify(r.json.claim), 'stderr:', String(r.err ?? r.stderr ?? '').trim()); }
