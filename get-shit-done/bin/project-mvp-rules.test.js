'use strict';

const { test, describe, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { loadPreset, renderPreset } = require('./project-deploy-render.js');
const { planDeploy, runCli, CONFIG } = require('./project-deploy.js');
const { availablePresets, MVP_PRESETS } = require('./project-context.js');

const PRESETS_ROOT = path.join(__dirname, '..', 'presets');
const GSD_TOOLS = path.join(__dirname, 'gsd-tools.js');

const tmpDirs = [];
const mkTmp = (prefix) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(d);
  return d;
};
afterEach(() => {
  while (tmpDirs.length > 0) fs.rmSync(tmpDirs.pop(), { recursive: true, force: true });
});

const writeAt = (root, rel, content) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), content);
};

function makePreset(entries) {
  const dir = mkTmp('gsd-mvp-preset-');
  entries.forEach((e) => writeAt(dir, e.src, e.text));
  const files = entries.map(({ src, dest, mode }) => ({ src, dest, kind: 'whole', ...(mode === undefined ? {} : { mode }) }));
  writeAt(dir, 'preset.json', JSON.stringify({ name: 'demo', version: '1', files }));
  return dir;
}

const A = { src: 'rules/a.md', dest: '.claude/rules/a.md', text: 'alpha\n', mode: 'mvp' };
const B = { src: 'rules/b.md', dest: '.claude/rules/b.md', text: 'beta\n' };
const dests = (r) => r.files.map((f) => f.dest);

describe('mode-gated preset files (SC2, A-n1v25v)', () => {
  test('an mvp file ships only when project.mode is exactly mvp', () => {
    const dir = makePreset([A, B]);
    assert.deepStrictEqual(dests(renderPreset(dir, { project: { mode: 'mvp' } })), [A.dest, B.dest]);
    for (const config of [{}, { project: { mode: 'standard' } }, { project: { mode: 'MVP' } }]) {
      assert.deepStrictEqual(dests(renderPreset(dir, config)), [B.dest]);
    }
  });

  test('project.mode resolves in every rendered file, a missing mode reads as standard, the config is not changed', () => {
    const dir = makePreset([{ src: 'rules/m.md', dest: '.claude/rules/m.md', text: 'mode {{project.mode}}\n' }]);
    const config = { project: { mode: 'mvp' } };
    const before = JSON.stringify(config);
    const r = renderPreset(dir, config);
    assert.deepStrictEqual(r.errors, []);
    assert.strictEqual(r.files[0].content.toString('utf8'), 'mode mvp\n');
    assert.strictEqual(renderPreset(dir, {}).files[0].content.toString('utf8'), 'mode standard\n');
    assert.strictEqual(JSON.stringify(config), before);
  });

  test('an invalid file mode is refused at load; mvp is accepted', () => {
    for (const mode of ['standard', true]) {
      const r = loadPreset(makePreset([{ ...B, mode }]));
      assert.strictEqual(r.ok, false);
      assert.ok(r.errors.includes(`invalid mode: ${String(mode)}`), JSON.stringify(r.errors));
    }
    assert.strictEqual(loadPreset(makePreset([A])).ok, true);
  });

  test('a preview before config exists lists only the files every mode ships', () => {
    const dir = makePreset([A, B]);
    const root = mkTmp('gsd-mvp-root-');
    const { report } = planDeploy({ root, command: 'diff', presetDir: dir });
    assert.deepStrictEqual(report.files.map((f) => f.path), [B.dest]);
  });
});

describe('MVP offers only base (A-n1v25v)', () => {
  test('MVP_PRESETS is base alone; availablePresets in mvp keeps only it', () => {
    assert.deepStrictEqual([...MVP_PRESETS], ['base']);
    assert.deepStrictEqual(availablePresets(PRESETS_ROOT, 'mvp'), ['base']);
    assert.ok(availablePresets(PRESETS_ROOT, 'standard').includes('igaming'));
    assert.ok(availablePresets(PRESETS_ROOT).includes('igaming'));
  });

  test('init new-project in an mvp project offers available_presets of base alone', () => {
    const root = mkTmp('gsd-mvp-cli-');
    writeAt(root, CONFIG, JSON.stringify({ project: { slug: 'demo', mode: 'mvp' } }));
    const r = spawnSync(process.execPath, [GSD_TOOLS, 'init', 'new-project', '--raw'], { cwd: root, encoding: 'utf8' });
    const out = r.stdout.trim();
    const json = out.startsWith('@file:') ? fs.readFileSync(out.slice('@file:'.length), 'utf8') : out;
    assert.deepStrictEqual(JSON.parse(json).available_presets, ['base']);
  });

  test('project init refuses igaming in mvp with the stated reason; standard is not refused for that reason', () => {
    const root = mkTmp('gsd-mvp-root-');
    writeAt(root, CONFIG, JSON.stringify({ project: { slug: 'demo', mode: 'mvp' }, stack: { capabilities: {} } }));
    const mvp = runCli(root, ['init', '--root', root, '--preset', 'igaming'], { presetsRoot: PRESETS_ROOT });
    assert.strictEqual(mvp.exitCode, 1);
    assert.deepStrictEqual(mvp.result.errors, [{ reason: 'preset igaming is not offered in MVP mode (project.mode mvp): use base' }]);
    writeAt(root, CONFIG, JSON.stringify({ project: { slug: 'demo' }, stack: { capabilities: {} } }));
    const std = runCli(root, ['init', '--root', root, '--preset', 'igaming'], { presetsRoot: PRESETS_ROOT });
    assert.ok(!std.result.errors.some((e) => /not offered in MVP mode/.test(e.reason)));
  });
});
