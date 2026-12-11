import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'explorer-test-'));
process.env.WATCHDOG_DATA = dir;
const { cleanProposals, appendUpdates, UPDATES_FILE } = await import('../src/agents/explorer.ts');
const { seoPlaybook } = await import('../src/agents/audience.ts');
after(() => rmSync(dir, { recursive: true, force: true }));

const proposal = (change = 'Regla concreta') => ({ title: 'Título', change, source_url: 'https://example.com', source_date: '', evidence: 'google' as const, why: '' });

test('cleanProposals validates and caps proposals', () => {
  assert.deepEqual(cleanProposals({}), []);
  const valid = proposal();
  assert.deepEqual(cleanProposals([{ ...valid, source_url: 'http://example.com' }, proposal(Array(81).fill('palabra').join(' ')), { ...valid, evidence: 'unknown' }]), []);
  assert.equal(cleanProposals(Array(6).fill(valid)).length, 5);
  assert.deepEqual(cleanProposals([{ title: 'T', change: 'C', source_url: 'https://example.com', evidence: 'estudio' }])[0], { title: 'T', change: 'C', source_url: 'https://example.com', source_date: '', evidence: 'estudio', why: '' });
});

test('updates retain the header and last 40 entries and appear in playbook', () => {
  assert.ok(!seoPlaybook().includes('=== ACTUALIZACIONES RECIENTES DEL PLAYBOOK'));
  appendUpdates([proposal('Primera')], '2026-01-01');
  assert.ok(readFileSync(UPDATES_FILE(), 'utf8').startsWith('# Actualizaciones del playbook (aprobadas por el Director)\n'));
  appendUpdates(Array.from({ length: 45 }, (_, i) => proposal(`Regla ${i}`)), '2026-01-02');
  const lines = readFileSync(UPDATES_FILE(), 'utf8').trimEnd().split('\n');
  assert.equal(lines.length, 41);
  assert.ok(lines[1].includes('Regla 5 Fuente:'));
  assert.ok(lines[40].includes('Regla 44 Fuente:'));
  assert.ok(seoPlaybook().includes('=== ACTUALIZACIONES RECIENTES DEL PLAYBOOK'));
  assert.ok(seoPlaybook().includes('Regla 44 Fuente:'));
  unlinkSync(UPDATES_FILE());
  assert.ok(!seoPlaybook().includes('=== ACTUALIZACIONES RECIENTES DEL PLAYBOOK'));
});
