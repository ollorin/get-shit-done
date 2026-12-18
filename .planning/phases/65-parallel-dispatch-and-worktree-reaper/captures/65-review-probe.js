'use strict';
// 65 final-review probe: real CLI in temp git repos (os.tmpdir), exit code computed from assertions.
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const root = process.argv[2];
const { makeProject, gsd, writeEvidence, completePhaseLikeWorkflow } = require(path.join(root, 'tests/helpers/roadmap-fixture.js'));
let fails = 0;
const check = (name, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`); if (!ok) fails += 1; };
const ids = (r) => (r.json && r.json.phases || []).map((x) => `${x.phase}${x.resumed ? '(resumed)' : ''}`);
const finish = (dir, n) => { writeEvidence(dir, n); completePhaseLikeWorkflow(dir, n); };
const sleeper = () => spawn('sleep', ['600'], { detached: false, stdio: 'ignore' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const git = (dir, ...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: 'pipe' });

(async () => {
  // A. two independent + one dependent
  const a = makeProject([{ n: '1', name: 'one' }, { n: '2', name: 'two' }, { n: '3', name: 'three', deps: 'Phase 1, Phase 2' }], {});
  const r1 = gsd(a, ['roadmap', 'next']);
  check('A1 first next returns [1,2], free_slots 0', JSON.stringify(ids(r1)) === '["1","2"]' && r1.json.free_slots === 0, `${JSON.stringify(ids(r1))} free=${r1.json.free_slots} action=${r1.json.action}`);
  finish(a, '1');
  const r2 = gsd(a, ['roadmap', 'next', '--exclude', '2']);
  check('A2 after 1 done, 2 live: nothing_ready (3 waits)', r2.json.action === 'nothing_ready', `action=${r2.json.action} phases=${JSON.stringify(ids(r2))} free=${r2.json.free_slots}`);
  finish(a, '2');
  const r3 = gsd(a, ['roadmap', 'next']);
  check('A3 after both: [3]', JSON.stringify(ids(r3)) === '["3"]', JSON.stringify(ids(r3)));
  fs.rmSync(a, { recursive: true, force: true });

  // B. finish-first: three independent, cap 2; 1 and 2 started; 2 live, 1 dead -> 1 resumed, not fresh 3
  const b = makeProject([{ n: '1', name: 'one' }, { n: '2', name: 'two' }, { n: '3', name: 'three' }], {});
  gsd(b, ['roadmap', 'next']);
  const b2 = gsd(b, ['roadmap', 'next', '--exclude', '2']);
  check('B1 finish-first: started 1 before fresh 3', JSON.stringify(ids(b2)) === '["1(resumed)"]', JSON.stringify(ids(b2)));
  const b3 = gsd(b, ['roadmap', 'next']);
  check('B2 no live: both started phases returned, fresh 3 not', JSON.stringify(ids(b3)) === '["1(resumed)","2(resumed)"]', JSON.stringify(ids(b3)));
  fs.rmSync(b, { recursive: true, force: true });

  // C. worktrees
  const c = makeProject([{ n: '1', name: 'one' }], {});
  fs.writeFileSync(path.join(c, '.gitignore'), '.tmp/\n'); git(c, 'add', '.gitignore'); git(c, 'commit', '-qm', 'ignore tmp');
  const live = sleeper(); const dead1 = sleeper(); const dead2 = sleeper();
  await wait(200);
  const addL = gsd(c, ['worktree', 'add', '--phase', '9', '--plan', '01', '--owner-pid', String(live.pid)]);
  const addC = gsd(c, ['worktree', 'add', '--phase', '9', '--plan', '02', '--owner-pid', String(dead1.pid)]);
  const addD = gsd(c, ['worktree', 'add', '--phase', '9', '--plan', '03', '--owner-pid', String(dead2.pid)]);
  check('C1 add registers three worktrees', [addL, addC, addD].every((r) => r.rc === 0 && r.json && r.json.created === true && fs.existsSync(r.json.path)), [addL, addC, addD].map((r) => `${r.rc}:${r.out.trim()}${r.err || ''}`).join(' | '));
  const rows = execFileSync('sqlite3', [path.join(c, '.git', 'gsd-state.db'), 'SELECT branch, phase_id, plan_id, owner_pid IS NOT NULL FROM worktrees ORDER BY branch'], { encoding: 'utf8' }).trim();
  check('C2 store rows hold branch/phase/plan/owner', rows === 'wt/9-01|9|01|1\nwt/9-02|9|02|1\nwt/9-03|9|03|1', rows.replace(/\n/g, ' ; '));
  fs.writeFileSync(path.join(addD.json.path, 'wip.txt'), 'uncommitted');
  dead1.kill('SIGKILL'); dead2.kill('SIGKILL'); await wait(300);
  const blocked = gsd(c, ['worktree', 'add', '--phase', '9', '--plan', '04']);
  check('C3 add refused while an orphan exists (A-05)', blocked.rc !== 0 && /orphan/.test(blocked.err + blocked.out), (blocked.err || blocked.out).trim().split('\n')[0]);
  const reap = gsd(c, ['worktree', 'reap']);
  const R = reap.json || {};
  check('C4 reap removes the clean orphan', reap.rc === 0 && (R.removed || []).some((x) => x.plan === '02') && !fs.existsSync(addC.json.path) && !/wt\/9-02/.test(git(c, 'branch')), JSON.stringify(R.removed));
  check('C5 reap keeps and reports the dirty orphan', (R.kept || []).some((x) => x.plan === '03' && x.reason === 'dirty') && fs.existsSync(path.join(addD.json.path, 'wip.txt')), JSON.stringify(R.kept));
  check('C6 reap never touches the live-owner worktree', R.live === 1 && fs.existsSync(addL.json.path) && /wt\/9-01/.test(git(c, 'branch')), `live=${R.live}`);
  // rerun of the killed dirty plan adopts its worktree and branch
  const rerun = gsd(c, ['worktree', 'add', '--phase', '9', '--plan', '03']);
  check('C7 rerun of killed plan adopts existing worktree+branch', rerun.rc === 0 && rerun.json && rerun.json.reused === true && fs.existsSync(path.join(addD.json.path, 'wip.txt')), `${rerun.rc} ${rerun.out.trim()} ${rerun.err || ''}`);
  // rerun when only the branch is left (row and dir gone)
  git(c, 'branch', 'wt/9-05');
  const br = gsd(c, ['worktree', 'add', '--phase', '9', '--plan', '05']);
  check('C8 add with a pre-existing wt/ branch attaches instead of -b', br.rc === 0 && br.json && br.json.created === true && fs.existsSync(br.json.path), `${br.rc} ${br.out.trim()} ${br.err || ''}`);
  const liveAdd = gsd(c, ['worktree', 'add', '--phase', '9', '--plan', '01']);
  check('C9 add refused on a worktree held by a live other owner', liveAdd.rc !== 0 && /held by pid/.test(liveAdd.err + liveAdd.out), (liveAdd.err || liveAdd.out).trim().split('\n')[0]);
  live.kill('SIGKILL');
  fs.rmSync(c, { recursive: true, force: true });
  // D. declared wave alone does not order plans in `ready`
  const dd = makeProject([{ n: '1', name: 'one' }], {});
  const pd = path.join(dd, '.planning', 'phases', '01-one'); fs.mkdirSync(pd, { recursive: true });
  fs.writeFileSync(path.join(pd, '01-01-PLAN.md'), '---\nwave: 1\nautonomous: true\nfiles_modified: [tests/a.test.js]\ndepends_on: []\n---\n<task type="auto"></task>\n');
  fs.writeFileSync(path.join(pd, '01-02-PLAN.md'), '---\nwave: 2\nautonomous: true\nfiles_modified: [src/a.js]\ndepends_on: []\n---\n<task type="auto"></task>\n');
  const idx = gsd(dd, ['phase-plan-index', '1']);
  console.log(`INFO D1 wave-1 + wave-2 plan without depends_on, disjoint files: ready=${JSON.stringify(idx.json && idx.json.ready)} (wave 2 starts with wave 1)`);
  fs.rmSync(dd, { recursive: true, force: true });
  console.log(`probe exit ${fails === 0 ? 0 : 1} (${fails} failed)`);
  process.exit(fails === 0 ? 0 : 1);
})();
