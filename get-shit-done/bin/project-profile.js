'use strict';

// Loader and validator for the `project` and `stack` blocks of .planning/config.json.
// Pure apart from loadProfile's single read; errors are returned as data, never thrown.

const fs = require('fs');
const path = require('path');
const {
  NEW_STACK_KEYS, NEW_SHAPE_CHECKS, RENDERED_TEXT_MAX, isRenderedText,
} = require('./project-profile-keys.js');
const uiQaDrivers = require('./ui-qa-driver.js');
const { doctorFindings, doctorLines, isBlocking } = require('./profile-defaults.js');
const { registryDirFor, readRegistry } = require('./project-registry-store.js');
const { projectChecks, presetGateScripts, isBlockingFinding, findingLine } = require('./profile-doctor-checks.js');

const REQUIRED_KEYS = Object.freeze([
  'project.slug',
  'project.owner_title',
  'project.risk_domains',
  'project.ruling_topics',
  'stack.commands.test_file',
]);

const KNOWN_PROJECT_KEYS = ['slug', 'owner_title', 'risk_domains', 'ruling_topics', 'mode'];
const KNOWN_STACK_KEYS = ['preset', 'preset_version', 'paths', 'commands', 'test_command_shapes', 'gates', 'services', 'capabilities', 'isolation', 'branch', ...NEW_STACK_KEYS];
const KNOWN_COMMAND_KEYS = Object.freeze(['test_file', 'test_all', 'test_unit', 'typecheck', 'lint', 'format', 'frontend_test', 'build', 'pre_pr_gate', 'search', 'test_timing', 'residue_check', 'unused_code']);
// A greenfield project has nothing to run yet: null or the literal 'none' acknowledges that for these four commands.
// It passes the gate with a warning and is skipped visibly by consumers; it is never the silent pass a literal `true` is.
const ACKNOWLEDGEABLE_COMMANDS = Object.freeze(['test_file', 'test_all', 'typecheck', 'lint']);
const isNotConfigured = (v) => v === null || v === 'none';
const COMMAND_PLACEHOLDERS = Object.freeze(['{root}', '{file}', '{paths}', '{project}']);
const KNOWN_PATH_KEYS = Object.freeze(['backend', 'migrations', 'api_globs', 'e2e_scenarios', 'frontends']);
const ARRAY_PATH_KEYS = Object.freeze(['api_globs', 'frontends']);
const KNOWN_CAPABILITY_KEYS = Object.freeze(['backend', 'web_ui', 'native_ui', 'ui_qa']);
const ISOLATION_KEYS = Object.freeze(['port_base', 'container_suffix', 'lock_dir', 'machine_locks']);
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const PLACEHOLDER_RE = /(?<!\$)\{[a-z_]+\}/g;
const SINGLE_QUOTED_RE = /'[^']*'/g;
const GATE_PATH_RE = /^[A-Za-z0-9._][A-Za-z0-9._/-]*$/;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNonEmptyString = (v) => typeof v === 'string' && v.trim().length > 0;
const isListOfNonEmpty = (v) => Array.isArray(v) && v.every(isNonEmptyString);
const problem = (key, reason) => ({ key, reason });

const nonEmptyCheck = (key, v) => (isNonEmptyString(v) ? [] : [problem(key, 'must be a non-empty string')]);
const listCheck = (key, v) => (isListOfNonEmpty(v) ? [] : [problem(key, 'must be an array of non-empty strings')]);
const uniqueCheck = (key, ids, label) => (new Set(ids).size === ids.length ? [] : [problem(key, `duplicate ${label}`)]);

const slugCheck = (key, v) => (typeof v === 'string' && SLUG_RE.test(v) ? [] : [problem(key, 'must match ^[a-z0-9][a-z0-9-]*$')]);

function uniqueStringsCheck(key, v) {
  if (!isListOfNonEmpty(v)) return [problem(key, 'must be an array of non-empty strings')];
  return uniqueCheck(key, v, 'value');
}

// Single-quoted text is shell literal (awk programs), so placeholders there are not read; `${NAME}` is shell expansion.
// With an odd number of quotes the pairing is unknowable, so nothing is stripped and every placeholder is read.
const isBalancedQuotes = (v) => (v.split("'").length - 1) % 2 === 0;
const placeholdersIn = (v) => (isBalancedQuotes(v) ? v.replace(SINGLE_QUOTED_RE, '') : v).match(PLACEHOLDER_RE) || [];

const renderedTextCheck = (key, v) => (isRenderedText(v)
  ? []
  : [problem(key, `must match ^[A-Za-z0-9 ._/-]+$ and be at most ${RENDERED_TEXT_MAX} characters (rendered into generated files)`)]);

// A branch name is also a git ref (git check-ref-format --branch): no space or control character, none of ~ ^ : ? * [ \ (the rendered-text
// alphabet already excludes them; they are named here so a widened alphabet cannot admit them), no @{, no leading -, not HEAD, no empty
// component (// or a leading or trailing /), no component starting with . or ending in .lock, no .., no trailing dot.
const BRANCH_REFUSED = [/[\x00-\x20\x7f~^:?*[\\]/, /^-/, /\.\./, /@\{/, /\.$/, /^@$/];
const branchOk = (v) => !BRANCH_REFUSED.some((re) => re.test(v)) && v !== 'HEAD'
  && v.split('/').every((c) => c.length > 0 && !c.startsWith('.') && !c.endsWith('.lock'));
const branchCheck = (key, v) => (isRenderedText(v) && branchOk(v)
  ? []
  : [problem(key, 'must be a git branch name: rendered text that git check-ref-format accepts (no space, no leading -, no //, no component starting with . or ending in .lock, no .., no trailing / or ., not HEAD)')]);

const gatePathCheck = (key, v) => (isNonEmptyString(v) && GATE_PATH_RE.test(v) && !v.split('/').includes('..')
  ? []
  : [problem(key, 'must be a repo-relative file path: letters, digits, . _ / -, no leading / or -, no .. segment')]);

function commandValueProblems(key, v) {
  if (!isNonEmptyString(v)) return [problem(key, 'must be a non-empty string')];
  const unknown = placeholdersIn(v).find((t) => !COMMAND_PLACEHOLDERS.includes(t));
  return unknown ? [problem(key, `unknown placeholder ${unknown}`)] : [];
}

function testFileProblems(key, value) {
  if (!isNonEmptyString(value) || placeholdersIn(value).includes('{file}')) return [];
  const reason = value.includes('{file}')
    ? '{file} is present only inside single quotes; it must be unquoted or double-quoted'
    : 'must contain the {file} placeholder';
  return [problem(key, reason)];
}

function commandsCheck(key, v) {
  if (!isObject(v)) return [problem(key, 'must be an object')];
  return Object.keys(v).flatMap((name) => {
    const k = `${key}.${name}`;
    const value = v[name];
    if (ACKNOWLEDGEABLE_COMMANDS.includes(name) && isNotConfigured(value)) return [];
    return [...commandValueProblems(k, value), ...(name === 'test_file' ? testFileProblems(k, value) : [])];
  });
}

function pathsCheck(key, v) {
  if (!isObject(v)) return [problem(key, 'must be an object')];
  return Object.keys(v).flatMap((name) => {
    const value = v[name];
    const ok = Array.isArray(value)
      ? value.every(isNonEmptyString)
      : !ARRAY_PATH_KEYS.includes(name) && isNonEmptyString(value);
    return ok ? [] : [problem(`${key}.${name}`, 'must be a non-empty string or an array of non-empty strings')];
  });
}

function gatesCheck(key, v) {
  if (!Array.isArray(v)) return [problem(key, 'must be an array of {id, run}')];
  const shape = v.flatMap((g, i) => (isObject(g) && isNonEmptyString(g.id) && isNonEmptyString(g.run)
    ? []
    : [problem(key, `entry ${i} needs non-empty id and run`)])).concat(v.flatMap((g, i) => (isObject(g) && g.needs_stack !== undefined && typeof g.needs_stack !== 'boolean'
    ? [problem(key, `entry ${i} needs_stack must be a boolean`)]
    : [])));
  return shape.length ? shape : uniqueCheck(key, v.map((g) => g.id), 'gate id');
}

function servicesCheck(key, v) {
  if (!Array.isArray(v)) return [problem(key, 'must be an array of {name, url}')];
  // health is a URL or path (probed with curl); health_cmd is the shell command, the only string a site evals.
  const optional = ['health', 'health_cmd', 'launch', 'ready'];
  const shape = v.flatMap((s, i) => {
    if (!(isObject(s) && isNonEmptyString(s.name) && isNonEmptyString(s.url))) {
      return [problem(key, `entry ${i} needs non-empty name and url`)];
    }
    if (s.health_cmd !== undefined && !isNonEmptyString(s.health_cmd)) {
      return [problem(key, `entry ${i} health_cmd must be a non-empty shell command that prints the HTTP status`)];
    }
    if (typeof s.health === 'string' && /[|;&$`]/.test(s.health)) {
      return [problem(key, `entry ${i} health is a shell command; move to health_cmd`)];
    }
    const bad = optional.find((f) => s[f] !== undefined && !isNonEmptyString(s[f]));
    return bad === undefined ? [] : [problem(key, `entry ${i} ${bad} must be a non-empty string`)];
  });
  return shape.length ? shape : uniqueCheck(key, v.map((s) => s.name), 'service name');
}

function capabilitiesCheck(key, v) {
  if (!isObject(v)) return [problem(key, 'must be an object')];
  const groups = ['backend', 'web_ui', 'native_ui'].flatMap((name) => (v[name] === undefined || v[name] === false || isObject(v[name])
    ? []
    : [problem(`${key}.${name}`, 'must be an object, or false to turn the group off')]));
  if (v.ui_qa === undefined) return groups;
  const u = v.ui_qa;
  const known = uiQaDrivers.listDrivers();
  const tierProblems = (t, path, want) => {
    if (!isObject(t) || !isNonEmptyString(t.driver)) return [problem(path, 'needs a non-empty driver')];
    if (!known.includes(t.driver)) return [problem(`${path}.driver`, `unknown driver "${t.driver}": known drivers are ${known.join(', ')}`)];
    const kind = uiQaDrivers.kindOf(t.driver);
    if (want !== undefined && kind !== want) return [problem(`${path}.driver`, `"${t.driver}" is a ${kind} driver; ${path} needs a ${want} driver`)];
    if (kind === 'command' && !isNonEmptyString(t.command)) return [problem(`${path}.command`, `command driver "${t.driver}" needs a non-empty command`)];
    const ok = (t.agent === undefined || isNonEmptyString(t.agent))
      && (t.command === undefined || isNonEmptyString(t.command))
      && (t.tool_prefix === undefined || typeof t.tool_prefix === 'string')
      && (t.reset_patterns === undefined || isListOfNonEmpty(t.reset_patterns))
      && (t.lock_wrappers === undefined || isListOfNonEmpty(t.lock_wrappers))
      && (t.lock_file === undefined || isNonEmptyString(t.lock_file))
      && (t.agent_aliases === undefined || isListOfNonEmpty(t.agent_aliases))
      && (t.ops === undefined || isObject(t.ops))
      && (t.viewports === undefined || (Array.isArray(t.viewports) && t.viewports.length > 0 && t.viewports.every((w) => isObject(w) && isNonEmptyString(w.name) && Number.isInteger(w.width) && w.width > 0)))
      && (t.recording === undefined || isObject(t.recording));
    return ok ? [] : [problem(path, 'agent, command, tool_prefix, lock_file non-empty strings; reset_patterns and lock_wrappers non-empty string lists; ops and recording objects; viewports a non-empty list of {name, width} with a positive integer width')];
  };
  const top = tierProblems(u, `${key}.ui_qa`);
  if (top.length || !isObject(u)) return [...groups, ...top];
  const topKind = uiQaDrivers.kindOf(u.driver);
  const nested = topKind === 'command'
    ? (u.mcp === undefined ? [] : tierProblems(u.mcp, `${key}.ui_qa.mcp`, 'mcp'))
    : (u.scripted === undefined ? [] : tierProblems(u.scripted, `${key}.ui_qa.scripted`, 'command'));
  const wrongKey = topKind === 'command' ? (u.scripted === undefined ? [] : [problem(`${key}.ui_qa.scripted`, 'only valid beside an MCP driver; this driver is already the scripted tier')])
    : (u.mcp === undefined ? [] : [problem(`${key}.ui_qa.mcp`, 'only valid beside a command driver; this driver is already the MCP tier')]);
  return [...groups, ...nested, ...wrongKey];
}

function isolationCheck(key, v) {
  if (!isObject(v)) return [problem(key, 'must be an object')];
  const fields = [
    ['port_base', (x) => Number.isInteger(x) && x >= 1024 && x <= 65535],
    ['container_suffix', isNonEmptyString],
    ['lock_dir', isNonEmptyString],
    ['machine_locks', isListOfNonEmpty],
  ];
  return fields.flatMap(([f, ok]) => (v[f] === undefined || ok(v[f]) ? [] : [problem(`${key}.${f}`, 'invalid value')]));
}

const SHAPE_CHECKS = Object.freeze([
  ['project.slug', slugCheck],
  ['project.owner_title', renderedTextCheck],
  ['stack.branch.default', branchCheck],
  ['project.risk_domains', uniqueStringsCheck],
  ['project.ruling_topics', uniqueStringsCheck],
  ['stack.preset', nonEmptyCheck],
  ['stack.preset_version', nonEmptyCheck],
  ['stack.paths', pathsCheck],
  ['stack.commands', commandsCheck],
  ['stack.commands.search', renderedTextCheck],
  ['stack.commands.pre_pr_gate', gatePathCheck],
  ['stack.test_command_shapes', listCheck],
  ['stack.gates', gatesCheck],
  ['stack.services', servicesCheck],
  ['stack.capabilities', capabilitiesCheck],
  ['stack.isolation', isolationCheck],
  ...NEW_SHAPE_CHECKS,
]);

const UNKNOWN_KEY_SCOPES = Object.freeze([
  ['project', KNOWN_PROJECT_KEYS],
  ['stack', KNOWN_STACK_KEYS],
  ['stack.commands', KNOWN_COMMAND_KEYS],
  ['stack.paths', KNOWN_PATH_KEYS],
  ['stack.capabilities', KNOWN_CAPABILITY_KEYS],
  ['stack.isolation', ISOLATION_KEYS],
]);

function loadResult(found, error, parsed) {
  return {
    found,
    error,
    project: isObject(parsed) ? parsed.project : undefined,
    stack: isObject(parsed) ? parsed.stack : undefined,
  };
}

function loadProfile(cwd) {
  const file = path.join(cwd, '.planning', 'config.json');
  if (!fs.existsSync(file)) return loadResult(false, null, undefined);
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch (e) {
    return loadResult(true, 'config.json is not valid JSON', undefined);
  }
  if (!isObject(parsed)) return loadResult(true, 'config.json root is not an object', undefined);
  return loadResult(true, null, parsed);
}

function getProfileValue(profile, keyPath) {
  if (typeof keyPath !== 'string' || !isObject(profile)) return undefined;
  const [root, ...rest] = keyPath.split('.');
  if (root !== 'project' && root !== 'stack') return undefined;
  return rest.reduce(
    (node, part) => (isObject(node) && Object.prototype.propertyIsEnumerable.call(node, part) ? node[part] : undefined),
    Object.prototype.propertyIsEnumerable.call(profile, root) ? profile[root] : undefined,
  );
}

function unknownKeyWarnings(profile) {
  return UNKNOWN_KEY_SCOPES.flatMap(([scope, known]) => {
    const node = getProfileValue(profile, scope);
    return isObject(node)
      ? Object.keys(node).filter((k) => !known.includes(k)).map((k) => `unknown key: ${scope}.${k}`)
      : [];
  }).sort();
}

const notConfiguredWarnings = (profile) => ACKNOWLEDGEABLE_COMMANDS
  .filter((name) => isNotConfigured(getProfileValue(profile, `stack.commands.${name}`)))
  .map((name) => `stack.commands.${name}: not configured yet`);

function report(configFound, missing, invalid, warnings) {
  const sortedMissing = [...missing].sort();
  const sortedInvalid = [...invalid].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return {
    ok: sortedMissing.length === 0 && sortedInvalid.length === 0,
    config_found: configFound,
    missing: sortedMissing,
    invalid: sortedInvalid,
    warnings,
  };
}

function validateProfile(profile) {
  const configFound = profile.found === true;
  if (profile.error) {
    return report(configFound, REQUIRED_KEYS, [problem('config.json', profile.error)], []);
  }
  const topLevel = [['project', profile.project], ['stack', profile.stack]].flatMap(([k, v]) => (
    v === undefined || isObject(v) ? [] : [problem(k, 'must be an object')]
  ));
  const shape = SHAPE_CHECKS.flatMap(([key, check]) => {
    const value = getProfileValue(profile, key);
    return value === undefined ? [] : check(key, value);
  });
  const missing = REQUIRED_KEYS.filter((key) => getProfileValue(profile, key) === undefined);
  return report(configFound, missing, [...topLevel, ...shape], [...unknownKeyWarnings(profile), ...notConfiguredWarnings(profile)]);
}

// True when projects.json holds an entry for this root. An unreadable registry counts as registered: the port stays blocking.
function isRegistered(cwd, env) {
  const dirOf = registryDirFor(env);
  if (!dirOf.ok) return true;
  const read = readRegistry(dirOf.dir);
  if (!read.ok) return true;
  const real = fs.realpathSync.native(cwd);
  return Object.values(read.data.projects).some((e) => e.root === real || e.root === cwd);
}

// Compares the project's stack block with the defaults table; exit 1 only for a missing or stale key of severity error.
function doctor(cwd) {
  const profile = loadProfile(cwd);
  if (profile.error || !profile.found) {
    const reason = profile.error ?? 'not found';
    return { exitCode: 1, result: { ok: false, reason }, text: `ERROR .planning/config.json: ${reason}\n` };
  }
  const stack = profile.stack ?? {};
  const findings = doctorFindings(stack, { hasScript: presetGateScripts(cwd, stack), registered: isRegistered(cwd, process.env) });
  const checks = projectChecks(cwd, stack);
  const blocking = findings.filter(isBlocking).length + checks.filter(isBlockingFinding).length;
  const other = findings.length + checks.length - blocking;
  const verdict = blocking === 0 ? 'up to date' : 'NOT up to date';
  const lines = [...doctorLines(findings), ...checks.map(findingLine), `doctor: ${verdict} (${blocking} blocking, ${other} other)`];
  const exitCode = blocking === 0 ? 0 : 1;
  // Config keys the project must commit itself, apart from framework files the upgrade owns.
  const blockingKeys = { project: findings.filter(isBlocking).map((f) => f.key), framework: checks.filter(isBlockingFinding).map((f) => f.key) };
  return { exitCode, result: { ok: exitCode === 0, blocking, other }, text: `${lines.join('\n')}\n`, blockingKeys };
}

function runCli(cwd, args) {
  const [sub, key] = args;
  if (sub === 'check') {
    const result = validateProfile(loadProfile(cwd));
    return { exitCode: result.ok ? 0 : 1, result };
  }
  if (sub === 'doctor') return doctor(cwd);
  if (sub === 'get') {
    if (typeof key !== 'string' || !/^(project|stack)(\.|$)/.test(key)) {
      return { exitCode: 1, error: 'profile keys start with project. or stack.' };
    }
    const profile = loadProfile(cwd);
    if (profile.error) return { exitCode: 1, error: profile.error };
    const value = getProfileValue(profile, key);
    if (value === undefined) return { exitCode: 1, error: `profile key not set: ${key}` };
    const rawValue = typeof value === 'string' ? value : JSON.stringify(value);
    return { exitCode: 0, result: { key, value }, rawValue };
  }
  return { exitCode: 1, error: 'Usage: profile <get <key>|check>' };
}

module.exports = {
  ACKNOWLEDGEABLE_COMMANDS,
  isNotConfigured,
  REQUIRED_KEYS,
  KNOWN_COMMAND_KEYS,
  KNOWN_CAPABILITY_KEYS,
  COMMAND_PLACEHOLDERS,
  loadProfile,
  getProfileValue,
  validateProfile,
  runCli,
};
