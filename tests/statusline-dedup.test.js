const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HOOK = path.join(__dirname, '..', 'hooks', 'gsd-statusline.js');

test('statusline never evicts the live session dedup keys, so subagent transcripts are not recounted', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gsd-sl-'));
  const proj = path.join(home, 'proj');
  const sid = 'live-session';
  const sub = path.join(home, `${sid}`, 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  fs.mkdirSync(proj, { recursive: true });
  const transcript = path.join(home, `${sid}.jsonl`);
  fs.writeFileSync(transcript, '');
  const line = JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(),
    message: { model: 'haiku', usage: { input_tokens: 1, output_tokens: 1 } } }) + '\n';
  for (let i = 0; i < 250; i++) fs.writeFileSync(path.join(sub, `a${i}.jsonl`), line);
  const input = JSON.stringify({ transcript_path: transcript, session_id: sid, workspace: { current_dir: proj } });
  const run = () => spawnSync(process.execPath, [HOOK], { input, env: { ...process.env, HOME: home, USERPROFILE: home } });
  run();
  run();
  const state = JSON.parse(fs.readFileSync(path.join(proj, '.planning', 'quota', 'session-usage.json'), 'utf8'));
  assert.strictEqual(state.tasks.length, 250);
});
