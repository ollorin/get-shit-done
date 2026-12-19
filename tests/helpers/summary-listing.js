'use strict';
// Fixtures list their plan's tagged commits in the SUMMARY (summary-commits check). A SUMMARY `NN-MM-SUMMARY.md`
// lists each commit whose subject carries `(NN-MM)`; a SUMMARY with a `commits:` frontmatter key is left alone.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function listHeadInSummaries(dir) {
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf-8' }).trim();
  const commits = git('log', '--format=%H %s', 'HEAD').split('\n').filter(Boolean).map((l) => ({ sha: l.slice(0, 40), subject: l.slice(41) }));
  for (const f of git('ls-files', '--cached', '--others', '--exclude-standard', '--', '*-SUMMARY.md').split('\n').filter(Boolean)) {
    const file = path.join(dir, f);
    const text = fs.readFileSync(file, 'utf-8');
    if (/^commits:/m.test(text)) continue;
    const stem = path.basename(f).replace(/-SUMMARY\.md$/, '');
    const listed = new Set(text.match(/\b[0-9a-f]{40}\b/g) || []);
    const missing = commits.filter((c) => c.subject.includes(`(${stem})`) && !listed.has(c.sha)).map((c) => c.sha);
    if (missing.length) fs.appendFileSync(file, `\n## Task Commits\n\n${missing.map((sha) => `- ${sha}\n`).join('')}`);
  }
}

module.exports = { listHeadInSummaries };
