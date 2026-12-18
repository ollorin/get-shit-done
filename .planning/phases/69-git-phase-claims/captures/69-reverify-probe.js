'use strict';
// Re-verification probes (pass-2 probe with git.base_branch: trunk, so the shared branch is a run branch, not the base). Temp repos and temp bare remotes only; nothing is pushed to origin of the GSD repo.
// Run: node 69-pass2-probe.js <repo root>. Exit code is the count of failed expectations.
const fs = require('fs'); const path = require('path'); const os = require('os');
const { execFileSync, spawnSync } = require('child_process');
const root = process.argv[2];
const { makeProject, gsd } = require(path.join(root, 'tests/helpers/roadmap-fixture.js'));
const TOOLS = path.join(root, 'get-shit-done/bin/gsd-tools.js');
const git = (d, ...a) => execFileSync('git', a, { cwd: d, encoding: 'utf-8' }).trim();
const INDEP = [{ n: '1', name: 'one' }, { n: '2', name: 'two' }, { n: '3', name: 'three' }];
const run = (dir) => {
  const r = spawnSync(process.execPath, [TOOLS, 'roadmap', 'next', '--start', '--raw'], { cwd: dir, encoding: 'utf-8', env: { ...process.env, GSD_LEGACY: '1' } });
  return { rc: r.status, json: JSON.parse(r.stdout), err: r.stderr.trim() };
};
const results = [];
const expect = (id, ok, detail) => { results.push(ok); console.log(`${id} ${ok ? 'AS_EXPECTED' : 'UNEXPECTED'} ${detail}`); };
function shared(cfg, remoteName = 'origin') {
  const base = makeProject(INDEP, { parallel: { max_phases: 1 }, git: { base_branch: 'trunk' }, ...cfg });
  gsd(base, ['roadmap', 'next']); git(base, 'add', '-A'); git(base, 'commit', '-q', '-m', 'state');
  const remote = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'r69p2-')), 'r.git');
  execFileSync('git', ['init', '-q', '--bare', remote]);
  git(base, 'remote', 'add', remoteName, remote);
  git(base, 'push', '-q', '-u', remoteName, 'HEAD');
  return { base, remote };
}
const clone = (remote, email, name = 'origin') => {
  const d = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'c69p2-')), 'c');
  execFileSync('git', ['clone', '-q', '-o', name, remote, d]);
  git(d, 'config', 'user.email', email); git(d, 'config', 'user.name', 'T');
  return d;
};
const remoteClaim = (remote, ref, k) => {
  const t = spawnSync('git', ['show', `${ref}:.planning/state/kv.jsonl`], { cwd: remote, encoding: 'utf-8' }).stdout || '';
  return t.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.key === `claim:${k}`).map((r) => JSON.parse(r.value).owner);
};

// P1: the only remote is not named origin, fresh run branch with no upstream: pushed with -u to that remote.
{ const { remote } = shared({}, 'team');
  const A = clone(remote, 'a@t', 'team');
  git(A, 'checkout', '-q', '-b', 'v1.0-run');
  const a = run(A);
  const up = spawnSync('git', ['rev-parse', '--abbrev-ref', '@{u}'], { cwd: A, encoding: 'utf-8' }).stdout.trim();
  expect('P1', a.json.claim.phases[0].status === 'pushed' && up === 'team/v1.0-run' && remoteClaim(remote, 'v1.0-run', 1)[0] === 'a@t',
    `claim=${JSON.stringify(a.json.claim.phases[0])} upstream=${up} remote_claim=${remoteClaim(remote, 'v1.0-run', 1)}`); }

// P2: a pre-commit hook refuses the claim commit: local/commit_failed, one notice, no push, the phase still starts.
{ const { remote } = shared({});
  const A = clone(remote, 'a@t');
  const before = git(remote, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(A, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const a = run(A);
  expect('P2', a.json.claim.phases[0].status === 'local' && a.json.claim.phases[0].push === 'commit_failed'
    && a.err.split('\n').length === 1 && git(remote, 'rev-parse', 'HEAD') === before && a.json.phase === '1',
  `claim=${JSON.stringify(a.json.claim.phases[0])} stderr_lines=${a.err.split('\n').length} remote_moved=${git(remote, 'rev-parse', 'HEAD') !== before}`); }

// P3: stale clone loses phase 1; the same pull brought C's claim on 2, so the re-decision skips 2 and takes 3 (no second rejected round).
{ const { remote } = shared({});
  const A = clone(remote, 'a@t'); const C = clone(remote, 'c@t'); const B = clone(remote, 'b@t');
  run(A); run(C);
  const b = run(B);
  expect('P3', JSON.stringify(b.json.claim.phases.map((p) => [p.phase, p.status, p.owner])) === JSON.stringify([['1', 'lost', 'a@t'], ['3', 'pushed', 'b@t']]) && b.json.phase === '3',
    `b.claim=${JSON.stringify(b.json.claim.phases.map((p) => [p.phase, p.status, p.owner]))} b.phase=${b.json.phase}`); }

// P4: upstream dump holds two lines for claim:1 (a union merge pushed without GSD), the superseded one first.
{ const { remote } = shared({});
  const A = clone(remote, 'a@t');
  run(A);
  gsd(A, ['roadmap', 'release', '1']);
  git(A, 'add', '-A'); git(A, 'commit', '-q', '--allow-empty', '-m', 'release events'); git(A, 'push', '-q');
  const B = clone(remote, 'b@t');
  const kvFile = path.join(A, '.planning/state/kv.jsonl');
  const releasedLine = fs.readFileSync(kvFile, 'utf-8').split('\n').find((l) => l.includes('"claim:1"'));
  run(A);
  const lines = fs.readFileSync(kvFile, 'utf-8').split('\n');
  const i = lines.findIndex((l) => l.includes('"claim:1"'));
  fs.writeFileSync(kvFile, [...lines.slice(0, i), releasedLine, ...lines.slice(i)].join('\n'));
  git(A, 'add', '-A'); git(A, 'commit', '-q', '-m', 'union merge without gsd'); git(A, 'push', '-q');
  const b = run(B);
  const p1 = b.json.claim.phases.find((p) => p.phase === '1');
  expect('P4', p1 && p1.status === 'lost' && b.json.phase !== '1',
    `b.claim=${JSON.stringify(b.json.claim.phases.map((p) => [p.phase, p.status, p.owner]))} b.phase=${b.json.phase} remote_claim1_lines=${JSON.stringify(remoteClaim(remote, 'HEAD', 1))}`); }

process.exitCode = results.filter((x) => !x).length;

// P5 (LOW-10): HEAD on the base branch (resolved from origin/HEAD, no config): local/base_branch, one notice, remote unmoved.
{ const base = makeProject(INDEP, { parallel: { max_phases: 1 } });
  gsd(base, ['roadmap', 'next']); git(base, 'add', '-A'); git(base, 'commit', '-q', '-m', 'state');
  const remote = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'r69p5-')), 'r.git');
  execFileSync('git', ['init', '-q', '--bare', remote]); git(base, 'remote', 'add', 'origin', remote); git(base, 'push', '-q', '-u', 'origin', 'HEAD');
  const A = clone(remote, 'a@t'); const before = git(remote, 'rev-parse', 'HEAD');
  const a = run(A);
  expect('P5', a.json.claim.phases[0].push === 'base_branch' && a.json.claim.phases[0].status === 'local' && a.err.split('\n').length === 1 && git(remote, 'rev-parse', 'HEAD') === before && a.json.phase === '1',
    `claim=${JSON.stringify(a.json.claim.phases[0])} stderr_lines=${a.err.split('\n').length} remote_moved=${git(remote, 'rev-parse', 'HEAD') !== before}`); }

// P6 (solo, no remote): local/no_remote, no notice, phase starts.
{ const base = makeProject(INDEP, { parallel: { max_phases: 1 } });
  gsd(base, ['roadmap', 'next']); git(base, 'add', '-A'); git(base, 'commit', '-q', '-m', 'state');
  git(base, 'config', 'user.email', 'solo@t');
  const a = run(base);
  expect('P6', a.json.claim.phases[0].push === 'no_remote' && a.json.claim.phases[0].status === 'local' && a.err === '' && a.json.phase === '1',
    `claim=${JSON.stringify(a.json.claim.phases[0])} stderr=${JSON.stringify(a.err)}`); }

process.exitCode = results.filter((x) => !x).length;
