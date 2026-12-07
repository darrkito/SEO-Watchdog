import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git, holdBackDraftConflicts } from '../src/agents/agents.ts';
import { openDb } from '../src/db.ts';

function fixture(t: TestContext, status = 'pending') {
  const wt = mkdtempSync(join(tmpdir(), 'wd-hold-back-'));
  t.after(() => rmSync(wt, { recursive: true, force: true }));
  git(wt, 'init', '-q', '-b', 'main');
  git(wt, 'config', 'user.email', 't@t'); git(wt, 'config', 'user.name', 't');
  writeFileSync(join(wt, 'a.txt'), 'original\n'); writeFileSync(join(wt, 'b.txt'), 'original\n');
  git(wt, 'add', '.'); git(wt, 'commit', '-qm', 'base');
  const base = git(wt, 'rev-parse', 'HEAD').trim();
  git(wt, 'checkout', '-qb', 'draft');
  writeFileSync(join(wt, 'a.txt'), 'draft\n'); git(wt, 'commit', '-qam', 'draft');
  git(wt, 'checkout', '-q', 'main');
  const db = openDb(':memory:'); t.after(() => db.close());
  db.prepare("INSERT INTO sites (id, url) VALUES (1, 'https://x.test')").run();
  db.prepare("INSERT INTO approvals (site_id, agent, kind, title, payload_json, diff, status) VALUES (1, 'writer', 'post', 'draft', ?, '', ?)").run(JSON.stringify({ branch: 'draft' }), status);
  const cfg: any = { worktree: wt, derivedPaths: [] };
  const fix = (both: boolean) => {
    writeFileSync(join(wt, 'a.txt'), 'fix\n');
    if (both) writeFileSync(join(wt, 'b.txt'), 'fix\n');
    git(wt, 'commit', '-qam', 'fix');
  };
  return { wt, db, cfg, base, fix };
}

test('holds back conflicting files while keeping the rest of the fix', (t) => {
  const { wt, db, cfg, fix } = fixture(t); fix(true);
  assert.deepEqual(holdBackDraftConflicts(db, 1, cfg), ['a.txt']);
  assert.equal(git(wt, 'diff', '--name-only', 'HEAD~1', 'HEAD').trim(), 'b.txt');
  git(wt, 'merge-tree', '--write-tree', 'HEAD', 'draft');
});

test('removes the fix commit when every file conflicts', (t) => {
  const { wt, db, cfg, base, fix } = fixture(t); fix(false);
  assert.deepEqual(holdBackDraftConflicts(db, 1, cfg), ['a.txt']);
  assert.equal(git(wt, 'rev-parse', 'HEAD').trim(), base);
});

test('ignores published drafts', (t) => {
  const { wt, db, cfg, fix } = fixture(t, 'published'); fix(false);
  const head = git(wt, 'rev-parse', 'HEAD');
  assert.deepEqual(holdBackDraftConflicts(db, 1, cfg), []);
  assert.equal(git(wt, 'rev-parse', 'HEAD'), head);
});
