'use strict';
// Runs the PRD commands that new-milestone.md prints, in a project with and without product folders.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const NM = fs.readFileSync(path.join(__dirname, '../get-shit-done/workflows/new-milestone.md'), 'utf-8');
const FIND = NM.match(/^PENDING_PRDS=.*$/m)[0];
const MOVE = NM.match(/^mkdir -p \.planning\/prds\/done\nif [\s\S]*?^fi$/m)[0];

const project = (files) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prd-folders-'));
  for (const f of files) {
    fs.mkdirSync(path.join(dir, '.planning/prds', path.dirname(f)), { recursive: true });
    fs.writeFileSync(path.join(dir, '.planning/prds', f), f);
  }
  return dir;
};
const sh = (dir, script) => spawnSync('bash', ['-c', script], { cwd: dir, encoding: 'utf-8' });
const list = (dir) => sh(dir, `${FIND}\necho "$PENDING_PRDS"`).stdout.trim().split('\n').filter(Boolean);
const move = (dir, prd, slug) =>
  sh(dir, MOVE.replaceAll('{SELECTED_PRD_PATH}', prd).replaceAll('{SELECTED_PRD_SLUG}', slug));

test('PRDs are found directly in pending and one product folder deep, done ones are not', () => {
  const dir = project(['pending/a.md', 'pending/app/b.md', 'pending/app/mockups/c.md', 'done/d.md']);
  assert.deepStrictEqual(list(dir), ['.planning/prds/pending/a.md', '.planning/prds/pending/app/b.md']);
  assert.deepStrictEqual(list(project(['done/d.md'])), []);
  fs.rmSync(dir, { recursive: true });
});

test('a PRD from a product folder moves to done; a second run skips it; a missing one stops', () => {
  const dir = project(['pending/app/b.md']);
  const from = '.planning/prds/pending/app/b.md';
  assert.strictEqual(move(dir, from, 'b').status, 0);
  assert.strictEqual(fs.readFileSync(path.join(dir, '.planning/prds/done/b.md'), 'utf-8'), 'pending/app/b.md');
  const again = move(dir, from, 'b');
  assert.strictEqual(again.status, 0);
  assert.match(again.stdout, /already moved/);
  assert.strictEqual(move(dir, '.planning/prds/pending/app/x.md', 'x').status, 1);
  fs.rmSync(dir, { recursive: true });
});
