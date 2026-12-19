'use strict';
// Reconciles a SUMMARY's commit list with the plan's tagged commits (form check: `verify phase-gate` form_errors).

const HEX = /\b[0-9a-f]{7,40}\b/g;

const tokens = (text) => (text ? text.match(HEX) || [] : []);

// An all-digit token (a duration, a count) is a commit only when it resolves; a token with a hex letter is always checked.
const candidates = (text, resolves) => tokens(text).filter((t) => /[a-f]/.test(t) || resolves(t));

// Every `## ` section whose heading matches, heading included, up to the next `## ` heading or the end of the file.
function sections(text, headingRe) {
  return [...text.matchAll(new RegExp(`^${headingRe}[^\\n]*(?:\\n(?!## )[^\\n]*)*`, 'gm'))].map((m) => m[0]).join('\n');
}

// The raw value of the frontmatter `commits:` key (inline list or indented `- ` lines), or null.
function frontmatterCommits(text) {
  const fm = (text.match(/^---\n([\s\S]*?)\n---/) || [])[1];
  const m = fm === undefined ? null : fm.match(/^commits:([^\n]*(?:\n[ \t]+-[^\n]*)*)/m);
  return m ? m[1] : null;
}

// Errors `{ code, detail }`: a tagged commit the SUMMARY does not list, a listed token that is not a commit,
// a frontmatter commit missing from the Self-Check section, or no commit list at all.
function summaryCommitsErrors({ summaryText, tagged, resolves }) {
  const fm = frontmatterCommits(summaryText);
  const taskText = sections(summaryText, '## Task Commits');
  if (fm === null && taskText === '') return [{ code: 'summary_commits_mismatch', detail: 'no commit list' }];
  const selfCheck = sections(summaryText, '## Self-Check');
  const listed = [...new Set([fm, taskText, selfCheck].flatMap((s) => candidates(s, resolves)))];
  const missing = tagged.filter((sha) => !listed.some((t) => sha.startsWith(t)));
  const unknown = listed.filter((t) => !resolves(t));
  const omitted = candidates(fm, resolves).filter((t) => !selfCheck.includes(t));
  return [
    ...missing.map((sha) => `missing ${sha.slice(0, 7)}`),
    ...unknown.map((t) => `not a commit ${t}`),
    ...omitted.map((t) => `self-check omits ${t}`),
  ].map((detail) => ({ code: 'summary_commits_mismatch', detail }));
}

module.exports = { summaryCommitsErrors };
