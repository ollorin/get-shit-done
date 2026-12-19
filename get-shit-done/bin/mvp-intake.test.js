/**
 * mvp-intake.test.js — phase 72-01: MVP catalogue, brief, stack fit and PRD check.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const mvp = require('./mvp-intake.js');

const CAT_PATH = path.join(__dirname, '..', 'presets', 'mvp-catalogue.json');
const shipped = () => JSON.parse(fs.readFileSync(CAT_PATH, 'utf8'));
const base = { core_function: 'Track bookings', target_group: 'Clinics' };
const answersFor = (over) => ({ ...base, ...over });

const storyLine = (id, core) => `- **${id}** As a user I do ${id}${core ? ' [core]' : ''}`;
const prdText = (mvpIds, storyLines) => ['# PRD', `**MVP (Phase 1):** ${mvpIds.join(', ')}`, ...storyLines].join('\n');
const corePrd = (slug) => ({ slug, text: prdText(['US-1', 'US-2'], [storyLine('US-1', true), storyLine('US-2', true)]) });

describe('risk domains per answer combination', () => {
  for (const sign_in of [false, true]) {
    for (const money_moves of [false, true]) {
      for (const stores_user_data of [false, true]) {
        test(`sign_in=${sign_in} money_moves=${money_moves} stores_user_data=${stores_user_data}`, () => {
          const r = mvp.deriveBrief(answersFor({ sign_in, money_moves, stores_user_data }), shipped());
          const expected = [];
          if (sign_in) expected.push('auth');
          if (money_moves) expected.push('payments');
          if (sign_in || stores_user_data) expected.push('personal_data');
          assert.strictEqual(r.ok, true, JSON.stringify(r));
          assert.deepStrictEqual(r.brief.risk_domains, expected);
        });
      }
    }
  }
});

describe('missing core input', () => {
  test('no target_group: missing is target_group', () => {
    const r = mvp.deriveBrief({ core_function: 'Track bookings' }, shipped());
    assert.strictEqual(r.ok, false);
    assert.deepStrictEqual(r.missing, ['target_group']);
  });
  test('neither text answer: both missing, in question order', () => {
    const r = mvp.deriveBrief({}, shipped());
    assert.strictEqual(r.ok, false);
    assert.deepStrictEqual(r.missing, ['core_function', 'target_group']);
  });
  test('whitespace-only core_function is missing', () => {
    const r = mvp.deriveBrief(answersFor({ core_function: '  ' }), shipped());
    assert.strictEqual(r.ok, false);
    assert.deepStrictEqual(r.missing, ['core_function']);
  });
  test('full answers are ok', () => {
    const r = mvp.deriveBrief(answersFor({}), shipped());
    assert.strictEqual(r.ok, true, JSON.stringify(r));
  });
});

describe('answer allow-list', () => {
  const invalid = [
    ['platforms outside its options', answersFor({ platforms: 'desktop' })],
    ['yes_no given as a string', answersFor({ sign_in: 'yes' })],
    ['unknown key', answersFor({ extra: 'x' })],
    ['__proto__ key from JSON', JSON.parse('{"core_function":"x","target_group":"y","__proto__":1}')],
  ];
  for (const [name, answers] of invalid) {
    test(`${name}: refused with one error`, () => {
      const r = mvp.deriveBrief(answers, shipped());
      assert.strictEqual(r.ok, false);
      assert.strictEqual(r.errors.length, 1, JSON.stringify(r.errors));
    });
  }
  test('valid answers carry no errors key', () => {
    const r = mvp.deriveBrief(answersFor({ platforms: 'both', sign_in: false }), shipped());
    assert.strictEqual(r.ok, true);
    assert.strictEqual('errors' in r, false);
  });
});

describe('defaults are reported', () => {
  test('only the two text answers: defaults applied and listed', () => {
    const r = mvp.deriveBrief(answersFor({}), shipped());
    assert.deepStrictEqual(r.brief.platforms, ['web']);
    assert.strictEqual(r.brief.sign_in, true);
    assert.strictEqual(r.brief.money_moves, true);
    assert.deepStrictEqual(r.defaulted, ['platforms', 'sign_in', 'money_moves']);
  });
  test('explicit values: nothing defaulted', () => {
    const r = mvp.deriveBrief(answersFor({ platforms: 'web', sign_in: true, money_moves: true }), shipped());
    assert.deepStrictEqual(r.defaulted, []);
  });
});

describe('stack fit', () => {
  const brief = (over) => mvp.deriveBrief(answersFor(over), shipped()).brief;
  const ids = (r) => r.stacks.map((s) => s.id);

  test('web without sign-in or payments fits the first web stack', () => {
    const r = mvp.fitStack(brief({ platforms: 'web', sign_in: false, money_moves: false }), [], shipped());
    assert.deepStrictEqual(ids(r), ['cloudflare']);
  });
  test('web with sign-in fits the Next.js stack, not the first one', () => {
    const r = mvp.fitStack(brief({ platforms: 'web', sign_in: true, money_moves: false }), [], shipped());
    assert.deepStrictEqual(ids(r), ['nextjs-supabase-redis']);
  });
  test('mobile with sign-in and payments fits the Flutter stack', () => {
    const r = mvp.fitStack(brief({ platforms: 'mobile', sign_in: true, money_moves: true }), [], shipped());
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.deploy, true);
    assert.deepStrictEqual(ids(r), ['flutter-supabase']);
  });
  test('both platforms: one entry per platform, web first', () => {
    const r = mvp.fitStack(brief({ platforms: 'both', sign_in: true, money_moves: true }), [], shipped());
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.deepStrictEqual(r.stacks.map((s) => s.platform), ['web', 'mobile']);
  });
  test('mobile:camera with both is covered on mobile', () => {
    const r = mvp.fitStack(brief({ platforms: 'both', sign_in: true, money_moves: true }), ['mobile:camera'], shipped());
    assert.strictEqual(r.ok, true, JSON.stringify(r));
  });
  test('unknown capability on mobile: refused, owner question irreversible with the proposal', () => {
    const r = mvp.fitStack(brief({ platforms: 'mobile' }), ['bluetooth_le'], shipped(), { technology: 'T', reason: 'R' });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.deploy, false);
    assert.deepStrictEqual(r.unsupported, [{ platform: 'mobile', needs: ['bluetooth_le'] }]);
    assert.strictEqual(r.owner_question.kind, 'assumption');
    assert.strictEqual(r.owner_question.reversibility, 'irreversible');
    assert.ok(r.owner_question.question.includes('T'));
    assert.ok(r.owner_question.question.includes('R'));
    assert.strictEqual(r.owner_question.default, 'T');
  });
  test('web:camera with both: unsupported on web only', () => {
    const r = mvp.fitStack(brief({ platforms: 'both', sign_in: true, money_moves: true }), ['web:camera'], shipped());
    assert.strictEqual(r.ok, false);
    assert.deepStrictEqual(r.unsupported.map((u) => u.platform), ['web']);
  });
  test('no proposal: default is owner names one technology', () => {
    const r = mvp.fitStack(brief({ platforms: 'mobile' }), ['bluetooth_le'], shipped());
    assert.strictEqual(r.owner_question.default, 'owner names one technology');
  });
});

describe('inputs are never changed', () => {
  test('answers, needs and catalogue are deep-equal to their copies after every call', () => {
    const answers = { core_function: 'Track bookings', target_group: 'Clinics' };
    const needs = ['camera'];
    const cat = shipped();
    const snap = [structuredClone(answers), structuredClone(needs), structuredClone(cat)];
    const b = mvp.deriveBrief(answers, cat);
    mvp.fitStack(b.brief, needs, cat, { technology: 'T', reason: 'R' });
    mvp.checkPrds([corePrd('a'), corePrd('b')], cat);
    assert.deepStrictEqual(answers, snap[0]);
    assert.deepStrictEqual(needs, snap[1]);
    assert.deepStrictEqual(cat, snap[2]);
  });
});

describe('PRD count and MVP boundary', () => {
  test('1 PRD and 5 PRDs: refused by count', () => {
    const one = mvp.checkPrds([corePrd('a')], shipped());
    const five = mvp.checkPrds(['a', 'b', 'c', 'd', 'e'].map(corePrd), shipped());
    assert.strictEqual(one.ok, false);
    assert.strictEqual(one.count, 1);
    assert.ok(one.errors.length >= 1);
    assert.strictEqual(five.ok, false);
    assert.ok(five.errors.length >= 1);
  });
  test('2 and 4 all-core PRDs: ok', () => {
    assert.strictEqual(mvp.checkPrds(['a', 'b'].map(corePrd), shipped()).ok, true);
    assert.strictEqual(mvp.checkPrds(['a', 'b', 'c', 'd'].map(corePrd), shipped()).ok, true);
  });
  test('off-core MVP story is reported by slug and story id', () => {
    const p = { slug: 'p', text: prdText(['US-1', 'US-2'], [storyLine('US-1', true), storyLine('US-2', false)]) };
    const r = mvp.checkPrds([p, corePrd('q')], shipped());
    assert.strictEqual(r.ok, false);
    assert.deepStrictEqual(r.off_core, [{ slug: 'p', story: 'US-2' }]);
  });
  test('an MVP story with no story line is off-core', () => {
    const p = { slug: 'p', text: prdText(['US-3'], [storyLine('US-1', true)]) };
    const r = mvp.checkPrds([p, corePrd('q')], shipped());
    assert.deepStrictEqual(r.off_core, [{ slug: 'p', story: 'US-3' }]);
  });
  test('a PRD without an MVP Boundary line is an error', () => {
    const p = { slug: 'p', text: '# PRD\n- **US-1** x [core]' };
    const r = mvp.checkPrds([p, corePrd('q')], shipped());
    assert.strictEqual(r.ok, false);
    assert.deepStrictEqual(r.errors, ['no MVP Boundary: p']);
  });
  test('template layout: MVP list on the next line, Phase 2 stories not counted', () => {
    const text = ['# PRD', '- **US-1** a [core]', '- **US-2** b', '- **US-3** c', '## MVP Boundary', '',
      '**MVP (Phase 1):**', 'US-1, US-2', '', '**Phase 2 (deferred):**', '- US-3', '', '---'].join('\n');
    const r = mvp.checkPrds([{ slug: 'p', text }, corePrd('q')], shipped());
    assert.deepStrictEqual(r.off_core, [{ slug: 'p', story: 'US-2' }]);
  });
  test('all MVP stories marked core: no off-core rows', () => {
    const r = mvp.checkPrds(['a', 'b'].map(corePrd), shipped());
    assert.deepStrictEqual(r.off_core, []);
  });
});

describe('shipped catalogue', () => {
  test('three known stacks with the names of D-v3pmc7, unique ids, web or mobile platforms', () => {
    const cat = shipped();
    assert.deepStrictEqual(cat.stacks.map((s) => s.name), [
      'Cloudflare Workers/Pages',
      'Next.js + Supabase + Redis',
      'Flutter with Supabase',
    ]);
    assert.strictEqual(new Set(cat.stacks.map((s) => s.id)).size, cat.stacks.length);
    assert.ok(cat.stacks.every((s) => ['web', 'mobile'].includes(s.platform)));
  });
  test('five questions and prd_count 2 to 4', () => {
    const cat = shipped();
    assert.strictEqual(cat.questions.length, 5);
    assert.deepStrictEqual(cat.prd_count, { min: 2, max: 4 });
  });
});

describe('gsd-tools mvp CLI', () => {
  const { spawnSync, execFileSync } = require('child_process');
  const os = require('os');
  const GSD_TOOLS = path.join(__dirname, 'gsd-tools.js');
  const DECISIONS = path.join(__dirname, 'decisions.js');
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-mvp-'));
  const mvpCli = (cwd, ...args) => spawnSync(process.execPath, [GSD_TOOLS, 'mvp', ...args], { encoding: 'utf8', cwd });
  const fullAnswers = JSON.stringify(answersFor({}));
  const prdFile = (dir, name, text) => {
    fs.writeFileSync(path.join(dir, `${name}.md`), text);
    return `${name}.md`;
  };

  test('auto stop: missing core input exits 1 and writes nothing', () => {
    const dir = tmp();
    const before = fs.readdirSync(dir);
    const r = mvpCli(dir, 'brief', '--answers', '{"core_function":"x"}');
    assert.strictEqual(r.status, 1, r.stderr);
    assert.deepStrictEqual(JSON.parse(r.stdout).missing, ['target_group']);
    assert.deepStrictEqual(fs.readdirSync(dir), before);
    const full = mvpCli(dir, 'brief', '--answers', fullAnswers);
    assert.strictEqual(full.status, 0, full.stderr);
    assert.ok(JSON.parse(full.stdout).brief.risk_domains.includes('auth'));
  });

  test('web-only fit exits 0 with the first web stack', () => {
    const r = mvpCli(tmp(), 'fit', '--answers', JSON.stringify(answersFor({ platforms: 'web', sign_in: false, money_moves: false })));
    assert.strictEqual(r.status, 0, r.stderr);
    assert.deepStrictEqual(JSON.parse(r.stdout).stacks.map((s) => s.id), ['cloudflare']);
  });

  test('owner question recorded as an irreversible assumption, nothing deployed', () => {
    const dir = tmp();
    execFileSync('git', ['init', '-q'], { cwd: dir });
    execFileSync('node', [GSD_TOOLS, 'state', 'migrate'], { cwd: dir });
    const r = mvpCli(dir, 'fit', '--answers', JSON.stringify(answersFor({ platforms: 'mobile' })), '--needs', 'bluetooth_le', '--proposal', 'T', '--proposal-reason', 'R');
    assert.strictEqual(r.status, 1, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.strictEqual(out.deploy, false);
    const q = out.owner_question;
    const add = spawnSync(process.execPath, [DECISIONS, 'add', '--kind', q.kind, '--source', 'new-project', '--question', q.question, '--default', q.default, '--reversibility', q.reversibility, '--global', '--cwd', dir], { encoding: 'utf8' });
    assert.strictEqual(add.status, 0, add.stderr + add.stdout);
    const list = spawnSync(process.execPath, [DECISIONS, 'list', '--cwd', dir], { encoding: 'utf8' });
    assert.ok(list.stdout.includes(q.question), list.stdout);
    assert.ok(list.stdout.includes('(assumed, irreversible)'), list.stdout);
  });

  test('PRD check: all-core pair exits 0; an off-core MVP story exits 1 and is named', () => {
    const dir = tmp();
    const ok1 = prdFile(dir, 'a', prdText(['US-1'], [storyLine('US-1', true)]));
    const ok2 = prdFile(dir, 'b', prdText(['US-1'], [storyLine('US-1', true)]));
    const good = mvpCli(dir, 'prds', ok1, ok2);
    assert.strictEqual(good.status, 0, good.stderr);
    assert.strictEqual(JSON.parse(good.stdout).count, 2);
    const off = prdFile(dir, 'c', prdText(['US-2'], [storyLine('US-2', false)]));
    const bad = mvpCli(dir, 'prds', ok1, off);
    assert.strictEqual(bad.status, 1, bad.stderr);
    assert.deepStrictEqual(JSON.parse(bad.stdout).off_core, [{ slug: 'c', story: 'US-2' }]);
  });

  test('usage and unreadable inputs exit 2; a valid call exits 0', () => {
    const dir = tmp();
    assert.strictEqual(mvpCli(dir, 'bogus').status, 2);
    assert.strictEqual(mvpCli(dir, 'brief', '--answers', '{').status, 2);
    assert.strictEqual(mvpCli(dir, 'prds', 'missing.md').status, 2);
    assert.strictEqual(mvpCli(dir, 'catalogue').status, 0);
  });
});

describe('shipped workflow text', () => {
  const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
  const NEW_PROJECT = 'workflows/new-project.md';
  const sectionOf = (text, heading, nextHeading) => text.slice(text.indexOf(heading), text.indexOf(nextHeading, text.indexOf(heading) + 1));

  test('auto check runs before git init in section 1', () => {
    const text = read(NEW_PROJECT);
    const setup = text.slice(text.indexOf('## 1. Setup'), text.indexOf('## 2'));
    const check = setup.indexOf('mvp brief --answers');
    assert.ok(check >= 0, 'section 1 runs mvp brief');
    assert.ok(check < setup.indexOf('git init'), 'the check precedes git init');
  });

  test('stack wait and the 5.7 section are wired', () => {
    const text = read(NEW_PROJECT);
    assert.ok(text.includes('mvp fit'));
    assert.ok(text.includes('--reversibility irreversible'));
    assert.ok(text.includes('## 5.7. MVP PRDs'));
    const s57 = sectionOf(text, '## 5.7. MVP PRDs', '## 6');
    assert.ok(s57.includes('--coordinated'));
    assert.ok(s57.includes('mvp prds'));
    assert.ok(s57.includes('Off-core MVP story'));
  });

  test('prd-v2 step 6 carries the core mark', () => {
    const text = read('workflows/prd-v2.md');
    const step6 = text.slice(text.indexOf('6. **MVP Boundary'), text.indexOf('7. **Non-Functional'));
    assert.ok(step6.includes('[core]'));
  });
});

describe('MVP PRD composition', () => {
  const prd = (slug, { done = true, approved = true } = {}) => ({
    slug,
    text: ['# PRD', done ? '<!-- stage: complete -->' : '<!-- stage: pm -->', approved ? '<!-- approval: owner -->' : ''].join('\n'),
  });

  test('one eligible PRD is selected', () => {
    const r = mvp.composePrds([prd('a')]);
    assert.deepStrictEqual(r.selected, ['a']);
    assert.deepStrictEqual(r.left_out, []);
  });
  test('three eligible PRDs are all selected in input order', () => {
    const r = mvp.composePrds([prd('a'), prd('b'), prd('c')]);
    assert.deepStrictEqual(r.selected, ['a', 'b', 'c']);
  });
  test('zero eligible: nothing selected', () => {
    const r = mvp.composePrds([prd('a', { done: false }), prd('b', { done: false })]);
    assert.deepStrictEqual(r.selected, []);
    assert.deepStrictEqual(r.left_out.map((l) => l.reason), ['incomplete', 'incomplete']);
  });
  test('an incomplete PRD is left out with reason incomplete', () => {
    const r = mvp.composePrds([prd('a'), prd('b', { done: false }), prd('c')]);
    assert.deepStrictEqual(r.selected, ['a', 'c']);
    assert.deepStrictEqual(r.left_out, [{ slug: 'b', reason: 'incomplete' }]);
  });
  test('a complete PRD without approval is left out with reason unapproved', () => {
    const r = mvp.composePrds([prd('a'), prd('b', { approved: false })]);
    assert.deepStrictEqual(r.selected, ['a']);
    assert.deepStrictEqual(r.left_out, [{ slug: 'b', reason: 'unapproved' }]);
  });
  test('inputs are never changed', () => {
    const prds = [prd('a'), prd('b', { done: false })];
    const snap = structuredClone(prds);
    mvp.composePrds(prds);
    assert.deepStrictEqual(prds, snap);
  });
});

describe('MVP delivery record', () => {
  const cat = () => shipped();
  const cloudflareOk = { stack: 'cloudflare', status: 'ok', url: 'https://x.pages.dev' };
  const flutterOk = {
    stack: 'flutter-supabase',
    status: 'ok',
    artifacts: ['build/app/outputs/bundle/release/app-release.aab', 'build/ios/ipa/app.ipa'],
  };
  const flutterFailed = { stack: 'flutter-supabase', status: 'failed', log: '.planning/milestones/v1-build-f.log' };
  const numbered = (record) => record.split('\n').filter((l) => /^\d+\. /.test(l)).map((l) => Number(l.split('.')[0]));

  test('web record holds the URL and the production deploy is owner step 1', () => {
    const r = mvp.deliveryRecord([cloudflareOk], cat());
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.delivered, true);
    assert.ok(r.record.includes('## Delivery: delivered'));
    assert.ok(r.record.includes('https://x.pages.dev'));
    assert.ok(r.record.includes('1. Production deploy: `npx wrangler pages deploy dist --branch main`.'));
  });
  test('mobile record lists both artifact paths and the store steps', () => {
    const r = mvp.deliveryRecord([flutterOk], cat());
    assert.strictEqual(r.delivered, true);
    assert.ok(r.record.includes('build/app/outputs/bundle/release/app-release.aab, build/ios/ipa/app.ipa'));
    for (const text of ['12 testers', '14 days', 'Data safety', 'account deletion', 'Submit for review']) {
      assert.ok(r.record.includes(text), text);
    }
  });
  test('web and mobile entries: two lines and owner steps numbered 1..n across both stacks', () => {
    const r = mvp.deliveryRecord([cloudflareOk, flutterOk], cat());
    assert.strictEqual(r.delivered, true);
    assert.strictEqual(r.record.split('\n').filter((l) => l.startsWith('- ')).length, 2);
    const steps = numbered(r.record);
    assert.deepStrictEqual(steps, steps.map((_, i) => i + 1));
    assert.ok(steps.length > 2);
  });
  test('a shared owner step of two stacks is listed once', () => {
    const nextOk = { stack: 'nextjs-supabase-redis', status: 'ok', url: 'https://x.vercel.app' };
    const r = mvp.deliveryRecord([nextOk, flutterOk], cat());
    assert.strictEqual(r.record.split('\n').filter((l) => l.includes('Database to production')).length, 1);
    const steps = numbered(r.record);
    assert.deepStrictEqual(steps, steps.map((_, i) => i + 1));
  });
  test('a failed build is NOT DELIVERED with its log path', () => {
    const r = mvp.deliveryRecord([flutterFailed], cat());
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.delivered, false);
    assert.ok(r.record.includes('## Delivery: NOT DELIVERED'));
    assert.ok(r.record.includes('.planning/milestones/v1-build-f.log'));
  });
  test('one ok entry beside a failed one is still NOT DELIVERED', () => {
    const r = mvp.deliveryRecord([cloudflareOk, flutterFailed], cat());
    assert.strictEqual(r.delivered, false);
  });
  test('missing preview credentials: first owner step names the variable and the preview command', () => {
    const r = mvp.deliveryRecord([{ stack: 'cloudflare', status: 'no_credentials' }], cat());
    assert.strictEqual(r.delivered, false);
    assert.ok(r.record.includes('no preview credentials (CLOUDFLARE_API_TOKEN unset)'));
    assert.ok(r.record.includes('### Owner steps\n1. Set CLOUDFLARE_API_TOKEN, then run `npx wrangler pages deploy dist --branch preview`.'));
  });
  test('unproven ok entries fail closed', () => {
    const cases = [
      { stack: 'cloudflare', status: 'ok', url: 'http://x' },
      { stack: 'cloudflare', status: 'ok' },
      { stack: 'flutter-supabase', status: 'ok', artifacts: [] },
    ];
    for (const entry of cases) {
      const r = mvp.deliveryRecord([entry], cat());
      assert.strictEqual(r.delivered, false, JSON.stringify(entry));
      assert.ok(r.record.includes('no URL or artifact reported'));
    }
  });
  test('a proven https URL is delivered', () => {
    assert.strictEqual(mvp.deliveryRecord([{ ...cloudflareOk, url: 'https://ok.example' }], cat()).delivered, true);
  });
  test('allow-lists and empty input refuse with ok false', () => {
    const bad = [
      [],
      [{ stack: 'unknown', status: 'ok', url: 'https://x' }],
      [{ stack: 'cloudflare', status: 'done', url: 'https://x' }],
      [{ stack: 'flutter-supabase', status: 'failed' }],
      [null],
      [{ stack: 'flutter-supabase', status: 'no_credentials' }],
    ];
    for (const results of bad) {
      const r = mvp.deliveryRecord(results, cat());
      assert.strictEqual(r.ok, false, JSON.stringify(results));
      assert.ok(r.errors.length >= 1);
    }
  });
  test('inputs are never changed', () => {
    const results = [cloudflareOk, flutterFailed];
    const c = cat();
    const snap = [structuredClone(results), structuredClone(c)];
    mvp.deliveryRecord(results, c);
    assert.deepStrictEqual(results, snap[0]);
    assert.deepStrictEqual(c, snap[1]);
  });
});

describe('gsd-tools mvp compose and record CLI', () => {
  const { spawnSync } = require('child_process');
  const os = require('os');
  const GSD_TOOLS = path.join(__dirname, 'gsd-tools.js');
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-mvp-rec-'));
  const run = (cwd, ...args) => spawnSync(process.execPath, [GSD_TOOLS, 'mvp', ...args], { encoding: 'utf8', cwd });
  const prdFile = (dir, name, done) => {
    const text = ['# PRD', done ? '<!-- stage: complete -->' : '<!-- stage: pm -->', '<!-- approval: owner -->'].join('\n');
    fs.writeFileSync(path.join(dir, `${name}.md`), text);
    return `${name}.md`;
  };

  test('compose: eligible PRDs exit 0; none eligible exits 1; no file exits 2', () => {
    const dir = tmp();
    const a = prdFile(dir, 'a', true);
    const b = prdFile(dir, 'b', true);
    const pm = prdFile(dir, 'pm', false);
    const all = run(dir, 'compose', a, b, pm);
    assert.strictEqual(all.status, 0, all.stderr);
    assert.deepStrictEqual(JSON.parse(all.stdout).selected, ['a', 'b']);
    assert.strictEqual(run(dir, 'compose', pm).status, 1);
    assert.strictEqual(run(dir, 'compose').status, 2);
    assert.strictEqual(run(dir, 'compose', 'missing.md').status, 2);
  });
  test('record: undelivered exits 1 and the file holds NOT DELIVERED and the log', () => {
    const dir = tmp();
    const results = JSON.stringify([{ stack: 'flutter-supabase', status: 'failed', log: 'LOG-PATH.log' }]);
    const r = run(dir, 'record', '--results', results, '--out', 'rec.md');
    assert.strictEqual(r.status, 1, r.stderr);
    const text = fs.readFileSync(path.join(dir, 'rec.md'), 'utf8');
    assert.ok(text.includes('NOT DELIVERED'));
    assert.ok(text.includes('LOG-PATH.log'));
  });
  test('record: delivered exits 0; bad JSON, a missing --out or a bad entry exit 2', () => {
    const dir = tmp();
    const good = JSON.stringify([{ stack: 'cloudflare', status: 'ok', url: 'https://x.pages.dev' }]);
    assert.strictEqual(run(dir, 'record', '--results', good, '--out', 'ok.md').status, 0);
    assert.strictEqual(run(dir, 'record', '--results', '[', '--out', 'bad.md').status, 2);
    assert.strictEqual(run(dir, 'record', '--results', good).status, 2);
    assert.strictEqual(run(dir, 'record', '--results', '[{"stack":"nope","status":"ok"}]', '--out', 'x.md').status, 2);
    assert.strictEqual(fs.existsSync(path.join(dir, 'bad.md')), false);
  });
});

describe('73-01 new-milestone MVP branch (shipped text)', () => {
  const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
  const NM = 'workflows/new-milestone.md';
  const sectionOf = (text, heading, nextHeading) => text.slice(text.indexOf(heading), text.indexOf(nextHeading, text.indexOf(heading) + 1));
  const MARK = 'MVP mode (`project_mode` mvp';

  test('standard K2 rule and the no-guessing sentence stay in the text', () => {
    const text = read(NM);
    assert.ok(text.includes('with exactly one PRD that is `stage: complete` and carries an approval line, select it; with none eligible or more than one, fall back'));
    assert.ok(text.includes('Never pick among several PRDs by guessing'));
  });
  test('every paragraph naming the MVP mechanics opens with the MVP marker', () => {
    const paragraphs = read(NM).split('\n\n');
    const mechanics = ['mvp compose', 'SELECTED_PRD_SLUGS', 'left out:', 'PRDs promoted'];
    const hits = paragraphs.filter((p) => mechanics.some((m) => p.includes(m)));
    assert.ok(hits.length >= 4, `expected four MVP paragraphs, got ${hits.length}`);
    assert.ok(hits.every((p) => p.startsWith(MARK)), hits.filter((p) => !p.startsWith(MARK)).join('\n---\n'));
  });
  test('MVP branch wired: 1.5 runs mvp compose, OG1 names left out, commit names PRDs promoted', () => {
    const text = read(NM);
    assert.ok(sectionOf(text, '## 1.5. Check for Pending PRDs', '## 2. Gather').includes('mvp compose'));
    assert.ok(sectionOf(text, '**Owner gate OG1', '## 10. Create Roadmap').includes('left out:'));
    assert.ok(sectionOf(text, '**Commit roadmap and PRD lifecycle', '**If PRD_DRIVEN=false:**').includes('PRDs promoted'));
  });
});

describe('73-01 ready build and delivery record (shipped text)', () => {
  const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
  const ER = read('workflows/execute-roadmap.md');
  const A0 = ER.slice(ER.indexOf('**A0. MVP ready build'), ER.indexOf('**A. Pre-PR quality gates**'));

  test('A0 ready build sits after the completion heading and before the pre-PR gate, and names the record, the file and the credential', () => {
    const start = ER.indexOf('**A0. MVP ready build');
    assert.ok(start > ER.indexOf('<step name="completion">'), 'inside completion');
    assert.ok(start < ER.indexOf('**A. Pre-PR quality gates**'), 'before the gate, so the push marker is not spent on the build');
    for (const text of ['mvp record', '-DELIVERY.md', 'credential_env', 'NOT DELIVERED']) {
      assert.ok(A0.includes(text), text);
    }
  });
  test('the initialize parse list carries project_mode', () => {
    const init = ER.slice(ER.indexOf('Parse the JSON for:'), ER.indexOf('**If `blocked_by_owner_gate`'));
    assert.ok(init.includes('`project_mode`'));
  });
  test('complete-milestone appends the delivery record and never calls NOT DELIVERED delivered', () => {
    const cm = read('workflows/complete-milestone.md');
    const entry = cm.slice(cm.indexOf('<step name="create_milestone_entry">'), cm.indexOf('<step name="evolve_project_full_review">'));
    assert.ok(entry.includes('-DELIVERY.md'));
    assert.ok(entry.includes('NOT DELIVERED'));
  });
});
