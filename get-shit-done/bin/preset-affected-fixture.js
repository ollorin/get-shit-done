'use strict';

// Shared fixture of the N+4 selector tests: a git repo with a .planning/config.json, run through the real affected-tests.mjs.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

// N4_SCRIPTS points the tests at another copy of the scripts (the base commit, to see a test red before its fix).
const SCRIPTS = process.env.N4_SCRIPTS ?? path.join(__dirname, '..', 'presets', 'base', 'scripts');
const dirs = [];

const write = (dir, rel, text = 'x') => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};

function repo(tests, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-n4-'));
  dirs.push(dir);
  const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, encoding: 'utf8' });
  git('init', '-q');
  write(dir, '.planning/config.json', JSON.stringify({ stack: { affected: { tests } } }));
  for (const [f, text] of Object.entries(files)) write(dir, f, text);
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  return dir;
}

const select = (dir, ...args) => spawnSync('node', [path.join(SCRIPTS, 'affected-tests.mjs'), 'HEAD', ...args], { cwd: dir, encoding: 'utf8' });
const selected = (dir) => {
  const r = select(dir);
  return { status: r.status, stderr: r.stderr, ...(r.status === 0 ? JSON.parse(r.stdout) : {}) };
};
const cleanup = () => { while (dirs.length > 0) fs.rmSync(dirs.pop(), { recursive: true, force: true }); };

module.exports = { repo, write, select, selected, cleanup, SCRIPTS };
