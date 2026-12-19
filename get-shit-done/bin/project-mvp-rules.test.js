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

const BASE = path.join(PRESETS_ROOT, 'base');
const OVERLAY = '.claude/rules/mvp-overlay.md';
const OVERLAY_MIRROR = '.planning/.gsd-preset-base/.claude/rules/mvp-overlay.md';
const CLAUDE_MD = 'CLAUDE.md';
const TERMS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'agnostic-lint', 'terms.json'), 'utf8'));
// One id per terms.json class matched on a line, with _ and - read as spaces (as preset-base.test.js does).
const termHitsOf = (text, ids = TERMS.classes.map((c) => c.id)) => TERMS.classes
  .filter((c) => ids.includes(c.id))
  .flatMap((c) => {
    const re = new RegExp(c.pattern, c.flags);
    return text.split('\n').filter((line) => re.test(line) || re.test(line.replace(/[_-]/g, ' '))).map(() => c.id);
  });
const MVP_CONFIG = { project: { slug: 'demo', mode: 'mvp' }, stack: { capabilities: {} } };
const STD_CONFIG = { project: { slug: 'demo' }, stack: { capabilities: {} } };

function gitRepo(config) {
  const root = mkTmp('gsd-mvp-repo-');
  assert.strictEqual(spawnSync('git', ['init', '-q', root]).status, 0);
  writeAt(root, CONFIG, JSON.stringify(config, null, 2));
  return root;
}

function runProject(root, args) {
  return spawnSync(process.execPath, [GSD_TOOLS, 'project', ...args, '--root', root, '--preset', 'base'], {
    encoding: 'utf8',
    env: { ...process.env, GSD_HOME: mkTmp('gsd-mvp-home-') },
  });
}

// The owner's edit: only project.mode changes; the keys init wired into the config stay.
function switchToStandard(root) {
  const cfg = JSON.parse(fs.readFileSync(path.join(root, CONFIG), 'utf8'));
  writeAt(root, CONFIG, JSON.stringify({ ...cfg, project: { ...cfg.project, mode: 'standard' } }, null, 2));
}

function deployed(root) {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== '.git') walk(abs); } else out.push(path.relative(root, abs).split(path.sep).join('/'));
    }
  };
  walk(root);
  return out.sort();
}

const snapshot = (root) => Object.fromEntries(deployed(root).map((f) => [f, fs.readFileSync(path.join(root, f))]));

describe('MVP overlay rule (SC2, D-d35hge, D-c9573e)', () => {
  test('the overlay deploys only when project.mode is exactly mvp: the standard deploy plus the overlay', () => {
    const mvpRoot = gitRepo(MVP_CONFIG);
    const stdRoot = gitRepo(STD_CONFIG);
    const mvp = runProject(mvpRoot, ['init']);
    assert.strictEqual(mvp.status, 0, mvp.stdout + mvp.stderr);
    const std = runProject(stdRoot, ['init']);
    assert.strictEqual(std.status, 0, std.stdout + std.stderr);
    assert.ok(deployed(mvpRoot).includes(OVERLAY));
    assert.ok(!deployed(stdRoot).includes(OVERLAY));
    const withoutOverlay = (files) => files.filter((f) => !f.endsWith('mvp-overlay.md'));
    assert.deepStrictEqual(withoutOverlay(deployed(mvpRoot)), withoutOverlay(deployed(stdRoot)));
    for (const mode of ['MVP', 'mvp ']) {
      const root = gitRepo({ project: { slug: 'demo', mode }, stack: { capabilities: {} } });
      assert.strictEqual(runProject(root, ['init']).status, 0);
      assert.ok(!deployed(root).includes(OVERLAY), `mode ${JSON.stringify(mode)} deploys no overlay`);
    }
  });

  test('switching to standard and syncing deletes the unedited overlay and changes nothing else but the mode line', () => {
    const root = gitRepo(MVP_CONFIG);
    assert.strictEqual(runProject(root, ['init']).status, 0);
    const before = snapshot(root);
    switchToStandard(root);
    const sync = runProject(root, ['sync']);
    assert.strictEqual(sync.status, 0, sync.stdout + sync.stderr);
    const after = snapshot(root);
    assert.strictEqual(after[OVERLAY], undefined);
    assert.strictEqual(after[OVERLAY_MIRROR], undefined);
    const changed = Object.keys({ ...before, ...after }).filter((f) => !(before[f] && after[f] && before[f].equals(after[f]))).sort();
    assert.deepStrictEqual(changed, [
      '.claude/rules/mvp-overlay.md',
      '.planning/.gsd-preset-base/.claude/rules/mvp-overlay.md',
      '.planning/.gsd-preset-base/CLAUDE.md',
      '.planning/config.json',
      '.planning/gsd-project-manifest.json',
      'CLAUDE.md',
    ]);
    const modeOnly = (buf) => buf.toString('utf8').replace('**Project mode:** mvp ', '**Project mode:** standard ');
    assert.strictEqual(modeOnly(before[CLAUDE_MD]), after[CLAUDE_MD].toString('utf8'));
    assert.deepStrictEqual(JSON.parse(sync.stdout).files.filter((r) => r.path === OVERLAY).map((r) => r.action), ['delete']);
  });

  test('an edited overlay is kept by sync and reported as an orphan', () => {
    const root = gitRepo(MVP_CONFIG);
    assert.strictEqual(runProject(root, ['init']).status, 0);
    writeAt(root, OVERLAY, 'edited by the owner\n');
    switchToStandard(root);
    const sync = runProject(root, ['sync']);
    assert.strictEqual(sync.status, 0, sync.stdout + sync.stderr);
    assert.strictEqual(fs.readFileSync(path.join(root, OVERLAY), 'utf8'), 'edited by the owner\n');
    assert.deepStrictEqual(JSON.parse(sync.stdout).files.filter((r) => r.path === OVERLAY).map((r) => r.action), ['orphan']);
  });

  test('CLAUDE.md names the mode in one line in both modes, with no placeholder left', () => {
    const mvpRoot = gitRepo(MVP_CONFIG);
    assert.strictEqual(runProject(mvpRoot, ['init']).status, 0);
    const mvpMd = fs.readFileSync(path.join(mvpRoot, CLAUDE_MD), 'utf8');
    assert.strictEqual(mvpMd.match(/^- \*\*Project mode:\*\* mvp /gm).length, 1);
    assert.ok(!mvpMd.includes('{{'));
    const stdRoot = gitRepo(STD_CONFIG);
    assert.strictEqual(runProject(stdRoot, ['init']).status, 0);
    const stdMd = fs.readFileSync(path.join(stdRoot, CLAUDE_MD), 'utf8');
    assert.strictEqual(stdMd.match(/^- \*\*Project mode:\*\* standard /gm).length, 1);
  });

  test('the overlay never relaxes a security rule and names the rules it defers to', () => {
    const text = fs.readFileSync(path.join(BASE, 'rules', 'mvp-overlay.md'), 'utf8');
    assert.match(text, /never over a security rule/);
    assert.ok(text.includes('handler-correctness.md'));
  });

  test('the overlay text carries no agnostic term class; an injected term is reported', () => {
    const text = fs.readFileSync(path.join(BASE, 'rules', 'mvp-overlay.md'), 'utf8');
    assert.deepStrictEqual(termHitsOf(text), []);
    assert.deepStrictEqual(termHitsOf(`${text}\nA payment rule.\n`), ['money']);
  });
});

describe('stack rule packs and the MVP pack step (SC1, MILE-61)', () => {
  const REPO = path.join(__dirname, '..', '..');
  const PACKS = path.join(PRESETS_ROOT, 'packs');
  const NEW_PROJECT = path.join(REPO, 'get-shit-done', 'workflows', 'new-project.md');
  const STACK_PACK_RE = /^Stack rules for ([^:]+):/;
  const PACK_TERM_IDS = ['igaming', 'game', 'reg', 'money', 'owner', 'paths', 'gates'];
  const STACKS = [
    { label: 'Cloudflare', technologies: ['Cloudflare'], capabilities: { backend: {}, web_ui: {} }, packs: [] },
    { label: 'Next.js + Supabase + Redis', technologies: ['Next.js', 'Supabase', 'Redis'], capabilities: { backend: {}, web_ui: {} }, packs: ['supabase'] },
    { label: 'Flutter + Supabase', technologies: ['Flutter', 'Supabase'], capabilities: { backend: {}, web_ui: false }, packs: ['flutter', 'supabase'] },
    { label: 'Flutter', technologies: ['Flutter'], capabilities: { backend: false, web_ui: false }, packs: ['flutter'] },
  ];
  const selectPacks = (technologies) => fs.readdirSync(PACKS).filter((name) => {
    const m = STACK_PACK_RE.exec(JSON.parse(fs.readFileSync(path.join(PACKS, name, 'preset.json'), 'utf8')).description);
    return m !== null && technologies.includes(m[1]);
  }).sort();
  const packInstall = (root, name) => spawnSync(process.execPath, [GSD_TOOLS, 'pack', 'install', name, '--root', root], { encoding: 'utf8' });

  test('each stack gets the packs its technologies name, selected from the shipped descriptions', () => {
    for (const s of STACKS) assert.deepStrictEqual(selectPacks(s.technologies), s.packs, s.label);
  });

  test('an MVP deploy plus the selected packs equals the standard deploy plus the overlay and the pack files', () => {
    for (const s of STACKS) {
      const mvpRoot = gitRepo({ project: { slug: 'demo', mode: 'mvp' }, stack: { capabilities: s.capabilities } });
      assert.strictEqual(runProject(mvpRoot, ['init']).status, 0, s.label);
      const packDests = s.packs.map((name) => {
        const r = packInstall(mvpRoot, name);
        assert.strictEqual(r.status, 0, r.stdout + r.stderr);
        return `.claude/rules/${name}.md`;
      });
      const stdRoot = gitRepo({ project: { slug: 'demo' }, stack: { capabilities: s.capabilities } });
      assert.strictEqual(runProject(stdRoot, ['init']).status, 0, s.label);
      const expected = [...deployed(stdRoot), OVERLAY, OVERLAY_MIRROR, ...packDests].sort();
      assert.deepStrictEqual(deployed(mvpRoot), expected, s.label);
    }
  });

  test('pack install copies only its rule file, reports no settings, and skips it on a second run', () => {
    const root = mkTmp('gsd-mvp-pack-');
    const first = JSON.parse(packInstall(root, 'supabase').stdout);
    assert.deepStrictEqual(first.copied, ['.claude/rules/supabase.md']);
    assert.strictEqual(first.manual_settings, null);
    const second = JSON.parse(packInstall(root, 'supabase').stdout);
    assert.deepStrictEqual(second.skipped, ['.claude/rules/supabase.md']);
  });

  test('the pack rule files and READMEs carry no product, regulatory or money term; an injected term is reported', () => {
    const files = ['flutter', 'supabase'].flatMap((name) => [path.join(PACKS, name, 'rules', `${name}.md`), path.join(PACKS, name, 'README.md')]);
    assert.deepStrictEqual(files.flatMap((f) => termHitsOf(fs.readFileSync(f, 'utf8'), PACK_TERM_IDS)), []);
    assert.deepStrictEqual(termHitsOf('a wallet rule\n', PACK_TERM_IDS), ['money']);
  });

  test('new-project 5.6 carries the MVP pack step and the install command; the agnostic lint passes', () => {
    const md = fs.readFileSync(NEW_PROJECT, 'utf8');
    assert.match(md, /Stack rules for/);
    assert.match(md, /pack install <name>/);
    assert.doesNotMatch(md, /Flutter|Supabase/);
    const lint = spawnSync(process.execPath, [path.join(REPO, 'scripts', 'agnostic-lint.js'), 'check'], { cwd: REPO, encoding: 'utf8' });
    assert.strictEqual(lint.status, 0, lint.stdout + lint.stderr);
  });
});
