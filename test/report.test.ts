import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.ts';
import { RULES } from '../src/catalog.ts';
import { grade, pickLang, aiPrompt, reportPage } from '../src/views/report.ts';

test('all rules have Spanish descriptions', () => {
  for (const [id, rule] of Object.entries(RULES)) for (const text of Object.values(rule.es)) assert.ok(text.trim(), id);
});
test('grades count each rule at its worst severity', () => {
  const row = (rule_id: string, severity: string) => ({ rule_id, severity });
  assert.deepEqual(grade([]), { score: 100, letter: 'A' });
  assert.deepEqual(grade([row('a', 'critical')]), { score: 75, letter: 'C' });
  assert.equal(grade([row('a', 'critical'), row('a', 'critical')]).score, 75);
  assert.equal(grade([row('a', 'warn'), row('a', 'critical')]).score, 75);
  assert.deepEqual(grade(Array.from({ length: 5 }, (_, i) => row(String(i), 'critical'))), { score: 0, letter: 'F' });
});
test('language and prompts', () => {
  assert.equal(pickLang('en', 'es-MX'), 'en');
  assert.equal(pickLang(null, 'es-MX,es'), 'es');
  assert.equal(pickLang(null, undefined), 'en');
  const urls = Array.from({ length: 12 }, (_, i) => `https://example.com/${i}`);
  const prompt = aiPrompt({ rule: 'title.missing', urls, platform: 'lovable', lang: 'es', site: 'example.com' });
  assert.ok(prompt.includes('Lovable') && prompt.includes(RULES['title.missing'].es.title) && prompt.includes('…y 2 más'));
  assert.equal(prompt.split('\n').filter(line => line.startsWith('- ')).length, 10);
  assert.ok(aiPrompt({ rule: 'title.missing', urls: [], platform: 'unknown', lang: 'es', site: 'example.com' }).includes('Otra / no sé'));
});
test('report shows open findings and escapes untrusted text', () => {
  const dir = mkdtempSync(join(tmpdir(), 'report-')), db = openDb(join(dir, 'db'));
  try {
    db.exec("INSERT INTO sites (id,url) VALUES (1,'https://www.example.com'); INSERT INTO sites (id,url,kind) VALUES (2,'https://rival.com','competitor'); INSERT INTO findings (site_id,rule_id,subject,severity,status,message) VALUES (1,'title.missing','https://example.com/<script>x</script>','critical','open','<script>x</script>'),(1,'ssl.error','https://example.com','critical','muted','hidden')");
    const html = reportPage(db, 1, 'es')!;
    assert.ok(html.includes(RULES['title.missing'].es.title));
    assert.ok(html.includes('75 de 100'));
    assert.ok(!html.includes('En Google Maps'));
    assert.ok(!html.includes(RULES['ssl.error'].es.title));
    assert.ok(!html.includes('class="app-nav"'));
    assert.ok(!html.includes('<script>x</script>'));
    assert.ok(html.includes('&lt;script&gt;x&lt;/script&gt;'));
    assert.equal(reportPage(db, 2, 'es'), null);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('info-only findings do not appear in group cards', () => {
  const dir = mkdtempSync(join(tmpdir(), 'report-info-')), db = openDb(join(dir, 'db'));
  try {
    db.exec("INSERT INTO sites (id,url) VALUES (1,'https://example.com'); INSERT INTO findings (site_id,rule_id,subject,severity,status,message) VALUES (1,'title.missing','https://example.com','info','open','note')");
    const html = reportPage(db, 1, 'es')!;
    const content = html.match(/<div class="card group-card"><div class="group-header"><div><h2>Cómo te ves en Google<\/h2>[\s\S]*?<\/div><\/div><\/div>/)?.[0];
    assert.ok(content);
    assert.ok(content.includes('Nada que arreglar aquí.'));
    assert.ok(content.includes('100/100'));
    assert.ok(!html.includes(RULES['title.missing'].es.title));
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
