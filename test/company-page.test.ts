import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.ts';
import { companyPage, companyPost } from '../src/views/company.ts';

test('company page and opportunity actions', () => {
  const dir = mkdtempSync(join(tmpdir(), 'company-page-')), db = openDb(join(dir, 'db'));
  try {
    db.exec("INSERT INTO sites (id,url) VALUES (1,'https://example.com')");
    const insert = db.prepare('INSERT INTO opportunities (site_id,expert,kind,subject,hypothesis,evidence_json,impact,confidence,effort,action) VALUES (1,?,?,?,?,?,3,3,1,?)');
    const owner = Number(insert.run('geo', 'listing', 'Directory', '<script>alert(1)</script>', JSON.stringify({ url: 'https://x.com', how: 'Sign up' }), 'owner').lastInsertRowid);
    db.prepare("UPDATE opportunities SET triaged_at = datetime('now') WHERE id = ?").run(owner);
    const other = Number(insert.run('contenido', 'improve', 'Article', 'Improve it', '{}', 'improver').lastInsertRowid);
    db.exec("INSERT INTO director_reports (site_id,kind,day,text) VALUES (0,'standup','2026-01-01','Standup text'); INSERT INTO knowledge_proposals (title,change,source_url,evidence,status,reason) VALUES ('Proposal title','change','https://example.com','evidence','accepted','reason')");
    const html = companyPage(db);
    for (const value of ['Team', 'Sign up', 'https://x.com', 'Standup text', 'Proposal title', 'Not doing it']) assert.ok(html.includes(value));
    assert.ok(!html.includes('<script>alert'));
    assert.ok(html.includes('&lt;script&gt;alert'));
    assert.equal(companyPost(db, new URLSearchParams({ id: String(owner), do: 'done' })), 'Marked as done.');
    assert.equal((db.prepare('SELECT status FROM opportunities WHERE id = ?').get(owner) as any).status, 'done');
    assert.throws(() => companyPost(db, new URLSearchParams({ id: String(owner), do: 'done' })), /no longer open/);
    companyPost(db, new URLSearchParams({ id: String(other), do: 'dismiss' }));
    assert.equal((db.prepare('SELECT status FROM opportunities WHERE id = ?').get(other) as any).status, 'dismissed');
    assert.throws(() => companyPost(db, new URLSearchParams({ id: 'bad', do: 'done' })), /Invalid request/);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
