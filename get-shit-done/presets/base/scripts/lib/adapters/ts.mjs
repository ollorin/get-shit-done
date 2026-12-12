// TypeScript / JavaScript graph: static, side-effect and dynamic imports and re-exports. A false edge (the words in a
// string) only widens a selection. Aliases: derive.aliases first, then those read from the project (aliases.mjs). It claims every file but Dart, so a project with no `adapters` key keeps its graph.
import path from 'node:path';
import { unique } from '../result.mjs';
import { autoAliases } from './aliases.mjs';

const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"\n]+)['"]/g;
const SUFFIXES = ['', '.ts', '.tsx', '.mts', '.js', '.mjs', '.jsx', '.astro', '/index.ts', '/index.tsx', '/index.js', '/index.mjs', '/index.astro'];
// "import type ... from 'x'" and "export type ... from 'x'" end at the closing quote, like IMPORT_RE: type-only edges. The
// clause is one specifier form (no ";" needed), so a semicolon-less "export type A = B" never reaches the next statement.
const SPECIFIERS = String.raw`(?:\*(?:\s+as\s+\w+)?|\{[^}]*\}|\w+)`;
const TYPE_IMPORT_RE = new RegExp(String.raw`\b(?:import|export)\s+type\s+${SPECIFIERS}\s*from\s*['"][^'"\n]+['"]`, 'g');
// "export * from 'x'" and "export { a } from 'x'": a barrel's re-export, the same module for the importer (no hop).
const REEXPORT_RE = new RegExp(String.raw`\bexport\s+${SPECIFIERS}\s*from\s*['"][^'"\n]+['"]`, 'g');

// Longest prefix first, sorted once per alias list (the lists are built once per run, autoAliases memoizes its result per file).
const sortedCache = new WeakMap();
const longestFirst = (aliases) => {
  if (!sortedCache.has(aliases)) sortedCache.set(aliases, [...aliases].sort((a, b) => b[0].length - a[0].length)); // style-gate:ignore memo of a pure sort
  return sortedCache.get(aliases);
};

function resolveWith(from, specifier, aliases, files) {
  const alias = longestFirst(aliases)
    .find(([prefix]) => specifier === prefix || specifier.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`));
  const relative = specifier.startsWith('./') || specifier.startsWith('../');
  if (!alias && !relative) return null;
  const target = alias ? alias[1] + specifier.slice(alias[0].length) : path.posix.join(path.posix.dirname(from), specifier);
  const stem = target.replace(/\.(m?js|jsx)$/, '');
  return [...SUFFIXES.map((s) => target + s), ...SUFFIXES.map((s) => stem + s)].find((f) => files.has(f)) ?? null;
}

// Explicit derive.aliases first, then the aliases read from the project's own files (ctx.autoAliases, aliases.mjs).
const resolveImport = (from, specifier, ctx) => resolveWith(from, specifier, ctx.aliases, ctx.files)
  ?? resolveWith(from, specifier, ctx.autoAliases?.(from) ?? [], ctx.files);

function edges(file, text, ctx) {
  const typeEnds = new Set([...text.matchAll(TYPE_IMPORT_RE)].map((m) => m.index + m[0].length));
  const reexportEnds = new Set([...text.matchAll(REEXPORT_RE)].map((m) => m.index + m[0].length));
  const kindAt = (end) => (typeEnds.has(end) ? 'type' : reexportEnds.has(end) ? 'reexport' : 'import');
  return [...text.matchAll(IMPORT_RE)]
    .map((m) => ({ to: resolveImport(file, m[1], ctx), kind: kindAt(m.index + m[0].length) }))
    .filter((e) => e.to !== null);
}

const parseManifest = (text) => {
  try {
    const parsed = JSON.parse(text);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch { return null; }
};
const devOf = (m) => (m.devDependencies !== null && typeof m.devDependencies === 'object' && !Array.isArray(m.devDependencies) ? m.devDependencies : {});
const withoutDev = (m) => JSON.stringify(Object.entries(m).filter(([k]) => k !== 'devDependencies'));

// A package.json change confined to devDependencies is no harness change, unless a changed package is one a candidate
// imports (imported: package names, such as the UI driver); dependencies and overrides ship in the served app.
export function pinOnlyManifest(before, after, imported = new Set()) {
  const [a, b] = [parseManifest(before), parseManifest(after)];
  if (a === null || b === null || withoutDev(a) !== withoutDev(b)) return false;
  const [da, db] = [devOf(a), devOf(b)];
  return !unique([...Object.keys(da), ...Object.keys(db)]).some((n) => da[n] !== db[n] && imported.has(n));
}

// The package a bare import specifier names ("@scope/pkg/sub" -> "@scope/pkg", "pkg/sub" -> "pkg").
const packageOf = (s) => s.split('/').slice(0, s.startsWith('@') ? 2 : 1).join('/');

export const ts = {
  id: 'ts',
  claims: (f) => !f.endsWith('.dart'),
  edges,
  context: (files, read) => ({ autoAliases: autoAliases(new Set(files), read) }),
  manifest: {
    match: /^package\.json$/,
    pinOnly: pinOnlyManifest,
    imported: (text) => [...text.matchAll(IMPORT_RE)].map((m) => packageOf(m[1])),
  },
};
