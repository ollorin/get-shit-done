'use strict';
/**
 * MVP intake: the brief from catalogue answers, stack fit, and the PRD check.
 * The pure functions return results; only runCli reads files (the catalogue and PRD files).
 */

const fs = require('fs');
const path = require('path');

const CATALOGUE_PATH = path.join(__dirname, '..', 'presets', 'mvp-catalogue.json');

const TYPE_CHECK = {
  text: (value) => {
    if (typeof value !== 'string') return { error: 'expected text' };
    const trimmed = value.trim();
    return trimmed === '' ? { missing: true } : { value: trimmed };
  },
  choice: (value, field) => (Object.hasOwn(field.options, value)
    ? { value: field.options[value] }
    : { error: `not one of ${Object.keys(field.options).join('|')}` }),
  yes_no: (value) => (typeof value === 'boolean' ? { value } : { error: 'expected true or false' }),
};

const readField = (field, answers, asked) => {
  const type = field.type ?? 'yes_no';
  if (!Object.hasOwn(answers, field.id)) {
    if (field.required) return { id: field.id, missing: true };
    const value = type === 'choice' ? field.options[field.default] : field.default;
    return { id: field.id, value, defaulted: asked && field.default !== undefined };
  }
  return { id: field.id, ...TYPE_CHECK[type](answers[field.id], field) };
};

const deriveBrief = (answers, cat) => {
  const allowed = new Set([...cat.questions, ...cat.inferred].map((f) => f.id));
  const unknown = Object.keys(answers)
    .filter((key) => !allowed.has(key))
    .map((key) => `unknown answer: ${key}`);
  const reads = [
    ...cat.questions.map((q) => readField(q, answers, true)),
    ...cat.inferred.map((f) => readField(f, answers, false)),
  ];
  const errors = [...unknown, ...reads.filter((r) => r.error).map((r) => `${r.id}: ${r.error}`)];
  const missing = reads.filter((r) => r.missing).map((r) => r.id);
  if (errors.length > 0 || missing.length > 0) return { ok: false, missing, errors };

  const values = Object.fromEntries(reads.filter((r) => 'value' in r).map((r) => [r.id, r.value]));
  const risk_domains = cat.risk_domains
    .filter((d) => d.when_any.some((key) => values[key] === true))
    .map((d) => d.id);
  const needs = [...new Set(cat.questions
    .filter((q) => values[q.id] === true && q.needs)
    .flatMap((q) => q.needs))];
  const defaulted = reads.filter((r) => r.defaulted).map((r) => r.id);
  return { ok: true, brief: { ...values, risk_domains, needs }, defaulted };
};

const parseNeed = (raw, platforms) => {
  const colon = raw.indexOf(':');
  if (colon < 0) return { need: raw, platform: null };
  const prefix = raw.slice(0, colon);
  return platforms.includes(prefix)
    ? { need: raw.slice(colon + 1), platform: prefix }
    : { error: `unknown need prefix: ${raw}` };
};

const fitPlatform = (platform, needs, stacks) => {
  const lacking = (stack) => needs.filter((n) => !stack.capabilities.includes(n));
  const covering = stacks.find((stack) => lacking(stack).length === 0);
  const leastLacking = stacks.reduce((best, stack) => {
    const missing = lacking(stack);
    return missing.length < best.length ? missing : best;
  }, needs);
  return { platform, stack: covering ?? null, lacking: leastLacking };
};

const namesOf = (stacks) => {
  const names = stacks.map((s) => s.name);
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
};

const ownerQuestion = (unsupported, proposal) => {
  const tail = proposal
    ? `Proposed: ${proposal.technology} (${proposal.reason}). Use it?`
    : 'Name one technology.';
  return {
    kind: 'assumption',
    reversibility: 'irreversible',
    question: `MVP stack: no known stack covers ${unsupported.platform}: ${unsupported.needs.join(', ')}. ${tail}`,
    default: proposal ? proposal.technology : 'owner names one technology',
  };
};

const fitStack = (brief, extraNeeds, cat, proposal) => {
  const platforms = [...new Set(cat.stacks.map((s) => s.platform))];
  const parsed = extraNeeds.map((raw) => parseNeed(raw, platforms));
  const errors = parsed.filter((p) => p.error).map((p) => p.error);
  if (errors.length > 0) return { ok: false, deploy: false, errors, unsupported: [], owner_question: null };

  const needsFor = (platform) => [...new Set([
    ...brief.needs,
    ...parsed.filter((p) => p.platform === null || p.platform === platform).map((p) => p.need),
  ])];
  const fits = brief.platforms.map((platform) => fitPlatform(
    platform,
    needsFor(platform),
    cat.stacks.filter((s) => s.platform === platform),
  ));
  const unsupported = fits
    .filter((f) => f.stack === null)
    .map((f) => ({ platform: f.platform, needs: f.lacking }));
  if (unsupported.length === 0) {
    const stacks = fits.map((f) => ({ platform: f.platform, id: f.stack.id, name: f.stack.name }));
    return { ok: true, deploy: true, stacks, names: namesOf(stacks) };
  }
  return { ok: false, deploy: false, unsupported, owner_question: ownerQuestion(unsupported[0], proposal) };
};

const MVP_SECTION = /\*\*MVP \(Phase 1\):\*\*([\s\S]*?)(?=\*\*Phase 2|\n## |\n---|$)/;
const STORY_ID = /US-\d+/g;

const checkPrd = (prd) => {
  const section = MVP_SECTION.exec(prd.text);
  if (!section) return { error: `no MVP Boundary: ${prd.slug}`, off_core: [] };
  const lines = prd.text.split('\n');
  const isCore = (id) => lines.some((l) => l.startsWith(`- **${id}**`) && l.includes('[core]'));
  const ids = [...new Set(section[1].match(STORY_ID) ?? [])];
  return { off_core: ids.filter((id) => !isCore(id)).map((id) => ({ slug: prd.slug, story: id })) };
};

const checkPrds = (prds, cat) => {
  const { min, max } = cat.prd_count;
  const results = prds.map(checkPrd);
  const count = prds.length;
  const countErrors = count < min || count > max ? [`PRD count ${count} outside ${min}-${max}`] : [];
  const errors = [...countErrors, ...results.filter((r) => r.error).map((r) => r.error)];
  const off_core = results.flatMap((r) => r.off_core);
  return { ok: errors.length === 0 && off_core.length === 0, count, off_core, errors };
};

const usage = (error) => ({ result: { error }, exitCode: 2 });
const ok = (result) => ({ result, exitCode: 0 });
const refusal = (result) => ({ result, exitCode: 1 });

const parseFlags = (args) => Object.fromEntries(args.flatMap((arg, i) => (
  arg.startsWith('--') && args[i + 1] !== undefined ? [[arg.slice(2), args[i + 1]]] : []
)));

const parseAnswers = (text) => {
  try {
    const value = JSON.parse(text);
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
};

const readPrd = (file, cwd) => {
  try {
    return { prd: { slug: path.basename(file, '.md'), text: fs.readFileSync(path.resolve(cwd, file), 'utf8') } };
  } catch {
    return { unreadable: file };
  }
};

const briefExit = (r) => ({ result: r, exitCode: r.ok ? 0 : (r.errors.length > 0 ? 2 : 1) });

const cmdBrief = (flags, cat) => {
  const answers = parseAnswers(flags.answers ?? '');
  return answers === undefined ? usage('--answers must be a JSON object') : briefExit(deriveBrief(answers, cat));
};

const cmdFit = (flags, cat) => {
  const answers = parseAnswers(flags.answers ?? '');
  if (answers === undefined) return usage('--answers must be a JSON object');
  const brief = deriveBrief(answers, cat);
  if (!brief.ok) return briefExit(brief);
  if (flags.proposal !== undefined && flags['proposal-reason'] === undefined) {
    return usage('--proposal needs --proposal-reason');
  }
  const proposal = flags.proposal === undefined
    ? undefined
    : { technology: flags.proposal, reason: flags['proposal-reason'] };
  const needs = flags.needs ? flags.needs.split(',').filter((n) => n !== '') : [];
  const fit = fitStack(brief.brief, needs, cat, proposal);
  if (fit.ok) return ok(fit);
  return { result: fit, exitCode: 'errors' in fit ? 2 : 1 };
};

const cmdPrds = (files, cat, cwd) => {
  if (files.length === 0) return usage('prds needs one or more PRD files');
  const read = files.map((file) => readPrd(file, cwd));
  const unreadable = read.filter((r) => r.unreadable).map((r) => r.unreadable);
  if (unreadable.length > 0) return usage(`unreadable PRD file: ${unreadable.join(', ')}`);
  const check = checkPrds(read.map((r) => r.prd), cat);
  return check.ok ? ok(check) : refusal(check);
};

const COMMANDS = {
  catalogue: (args, cat) => ok(cat),
  brief: (args, cat) => cmdBrief(parseFlags(args), cat),
  fit: (args, cat) => cmdFit(parseFlags(args), cat),
  prds: (args, cat, cwd) => cmdPrds(args, cat, cwd),
};

const readCatalogue = () => {
  try {
    return { cat: JSON.parse(fs.readFileSync(CATALOGUE_PATH, 'utf8')) };
  } catch {
    return { error: 'catalogue unreadable' };
  }
};

const runCli = (args, cwd) => {
  const [sub, ...rest] = args;
  if (sub === undefined || !Object.hasOwn(COMMANDS, sub)) return usage(`unknown mvp subcommand: ${sub ?? ''}`);
  const loaded = readCatalogue();
  if (loaded.error) return usage(loaded.error);
  return COMMANDS[sub](rest, loaded.cat, cwd);
};

module.exports = { deriveBrief, fitStack, checkPrds, runCli };
