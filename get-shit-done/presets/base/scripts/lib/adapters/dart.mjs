// Dart graph: relative and own-package ("package:<name>/...", resolved to <pubspec dir>/lib/...) imports and
// exports; "part" and "part of" are same-library edges. pubspec.yaml is the manifest: a change confined to dev_dependencies
// is pin-only unless a changed package is one a candidate imports.
// A conditional import (import 'a.dart' if (dart.library.io) 'b.dart') gives an edge to every URI. `part of <name>;` without
// quotes has no edge of its own; the library's `part` edge covers it.
// Limit: with routes_in_text, a central router that imports every page makes one page change select every test naming a
// route of that router; use one route file per screen.
import path from 'node:path';
import { unique } from '../result.mjs';

const DIRECTIVE_RE = /^[ \t]*(import|export|part)[ \t]+(?:of[ \t]+)?['"]([^'"\n]+)['"]([^;\n]*)/gm;
// A conditional import's later URIs: import 'a.dart' if (dart.library.io) 'b.dart';
const CONFIG_RE = /\bif[ \t]*\([^)\n]*\)[ \t]*['"]([^'"\n]+)['"]/g;
const packageSpecifier = (spec) => /^package:([^/]+)\/(.+)$/.exec(spec);

function resolve(file, spec, ctx) {
  const pkg = packageSpecifier(spec);
  if (pkg) {
    const dir = ctx.packages.get(pkg[1]);
    return dir === undefined ? null : path.posix.join(dir, 'lib', pkg[2]);
  }
  return /^[a-z]+:/.test(spec) ? null : path.posix.join(path.posix.dirname(file), spec);
}

function edges(file, text, ctx) {
  return [...text.matchAll(DIRECTIVE_RE)]
    .flatMap((m) => [[m[2], m[1]], ...[...m[3].matchAll(CONFIG_RE)].map((c) => [c[1], m[1]])])
    .map(([spec, directive]) => ({ to: resolve(file, spec, ctx), kind: directive === 'part' ? 'part' : 'import' }))
    .filter((e) => e.to !== null && ctx.files.has(e.to));
}

const NAME_RE = /^name:[ \t]*([\w.-]+)/m;

// Package name to the directory of its pubspec.yaml.
function context(files, read) {
  const named = files.filter((f) => path.posix.basename(f) === 'pubspec.yaml')
    .map((f) => [NAME_RE.exec(read(f) ?? '')?.[1], path.posix.dirname(f)])
    .filter(([name]) => name !== undefined);
  return { packages: new Map(named.map(([name, dir]) => [name, dir === '.' ? '' : dir])) };
}

// Consecutive lines grouped under each line `starts` accepts, keyed by `keyOf` of that first line.
const group = (lines, starts, keyOf) => lines.reduce((acc, l) => {
  if (starts(l)) return [...acc, { key: keyOf(l), lines: [l] }];
  return acc.length === 0 ? acc : [...acc.slice(0, -1), { ...acc.at(-1), lines: [...acc.at(-1).lines, l] }];
}, []);
const contentLines = (text) => text.replace(/\r/g, '').split('\n').filter((l) => l.trim() !== '' && !l.trim().startsWith('#'));
const asMap = (groups) => new Map(groups.map((g) => [g.key, g.lines.join('\n')]));
const keyOf = (l) => l.trim().split(':')[0];
const topLevel = (text) => asMap(group(contentLines(text), (l) => /^\S/.test(l), keyOf));
const devEntries = (text) => asMap(group((topLevel(text).get('dev_dependencies') ?? '').split('\n').slice(1), (l) => /^ {1,2}\S/.test(l), keyOf));
const withoutDev = (text) => JSON.stringify([...topLevel(text)].filter(([k]) => k !== 'dev_dependencies'));

export function pinOnlyPubspec(before, after, imported = new Set()) {
  if (withoutDev(before) !== withoutDev(after)) return false;
  const [a, b] = [devEntries(before), devEntries(after)];
  return !unique([...a.keys(), ...b.keys()]).some((n) => a.get(n) !== b.get(n) && imported.has(n));
}

export const dart = {
  id: 'dart',
  claims: (f) => f.endsWith('.dart'),
  edges,
  context,
  manifest: {
    match: /(^|\/)pubspec\.yaml$/,
    pinOnly: pinOnlyPubspec,
    imported: (text) => [...text.matchAll(/['"]package:([^/'"]+)\//g)].map((m) => m[1]),
  },
};
