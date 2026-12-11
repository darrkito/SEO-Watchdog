import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.ts';
import { draftWarnings } from '../src/agents/warnings.ts';
import { agentsPost } from '../src/agents/page.ts';
import { approvalCard, readableDiff } from '../src/views/approve.ts';
import { todayPage } from '../src/views/today.ts';

test('warnings, stale bulk selection, and Today inbox', () => {
  const dir = mkdtempSync(join(tmpdir(), 'today-')), db = openDb(join(dir, 'db'));
  try {
    db.exec("INSERT INTO sites (id,url) VALUES (1,'https://example.com');");
    const a: any = { id: 2, site_id: 1, kind: 'post', title: 'Update', payload_json: '{"slug":"a","director":{"verdict":"ok","score":9}}', diff: '', created_at: null };
    assert.deepEqual(draftWarnings(db, a), []);
    assert.match(draftWarnings(db, { ...a, payload_json: 'bad' })[0], /could not be read/);
    assert.match(draftWarnings(db, { ...a, payload_json: '{"hybrid":{"problems":["Bad fact"]}}' })[0], /Bad fact/);
    assert.match(draftWarnings(db, { ...a, kind: 'fix', payload_json: '{"files":["src/x.ts"]}' })[0], /outside the content folders/);
    db.prepare("INSERT INTO approvals (site_id,agent,kind,title,payload_json,diff,status,decided_at) VALUES (1,'writer','post','Old',?,'','published',datetime('now'))").run(a.payload_json);
    assert.match(draftWarnings(db, a)[0], /changed on/);
    db.prepare("INSERT INTO approvals (id,site_id,agent,kind,title,payload_json,diff,status) VALUES (2,1,'writer','post','Warned',?,'','pending'),(3,1,'writer','post','Done','{}','','rejected')").run(a.payload_json);
    assert.equal(agentsPost(db, 'approve-safe', new URLSearchParams('id=2&id=3&id=999')), '0 queued, 3 skipped.');
    db.exec('DELETE FROM approvals');
    assert.match(todayPage(db), /Nothing needs you/);
    db.exec("INSERT INTO questions (site_id,slug,topic_title,question) VALUES (1,'topic','Topic','What colour?')");
    assert.match(todayPage(db), /action="\/agents\/question"/);
    const card = approvalCard(db, { ...a, diff: 'diff --git a/a.md b/a.md\n+++ b/a.md\n+<script>alert(1)</script>' }).__html;
    assert.ok(!card.includes('<script>alert(1)</script>')); assert.match(card, /&lt;script&gt;/);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('readable diff handles markdown, TypeScript and Python HTML', () => {
  const diff = 'diff --git a/a.md b/a.md\n+++ b/a.md\n+title: "Hello"\n+## Heading\n+Some **useful** [text](https://example.com).\ndiff --git a/b.ts b/b.ts\n+++ b/b.ts\n+heading: "A clear title",\n+"Useful sentence here",\ndiff --git a/c.py b/c.py\n+++ b/c.py\n+"<h2>Another heading</h2>"\n+"<p>Helpful words.</p>"';
  const text = readableDiff(diff).flatMap(x => x.blocks).map(x => x.text).join(' | ');
  for (const phrase of ['Title: Hello', 'Heading', 'Some useful text.', 'A clear title', 'Useful sentence here', 'Another heading', 'Helpful words.']) assert.ok(text.includes(phrase), text);
});

 test('readable diff cleans quoted keys, list markers and metadata', () => {
  const diff = `diff --git a/post.py b/post.py
+++ b/post.py
+"slug": "my-post",
+"title": "A useful title",
+"h1": "Another title"
+"desc": "A description",
+- question: "¿Cómo funciona?"
+date: 2026-12-07
+image: /images/photo.jpg`;
  assert.deepEqual(readableDiff(diff).flatMap(x => x.blocks).map(x => x.text), ['Title: A useful title', 'Title: Another title', 'Description: A description', '¿Cómo funciona?']);
});
