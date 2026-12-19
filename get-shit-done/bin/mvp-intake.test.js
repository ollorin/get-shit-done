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
