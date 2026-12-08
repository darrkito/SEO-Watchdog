import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { collect } from '../src/agents/collect.ts';

test('collect backfills each GSC source independently with its dimensions', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE metrics (site_id INTEGER, source TEXT, date TEXT, query TEXT, page TEXT, clicks REAL, impressions REAL, position REAL, PRIMARY KEY (site_id, source, date, query, page))');
  db.prepare("INSERT INTO metrics VALUES (1, 'gsc', '2000-01-01', 'old', 'old', 0, 0, 0)").run();
  db.prepare("INSERT INTO metrics VALUES (1, 'gsc_site', '2000-01-01', '', '', 0, 0, 0)").run();
  const calls: { from: string; to: string; dimensions: string[] }[] = [];
  const fake: typeof import('../src/gsc.ts').dailyRows = async (_key, _property, _url, from, to, dimensions = []) => {
    calls.push({ from, to, dimensions });
    return [{ date: to, query: dimensions.includes('query') ? 'term' : '', page: dimensions.includes('page') ? 'url' : '', clicks: 1, impressions: 2, position: 3 }];
  };
  const oldKey = process.env.BING_WEBMASTER_API_KEY; delete process.env.BING_WEBMASTER_API_KEY;
  try { assert.deepEqual(await collect(db, { id: 1, url: 'https://example.com/', gsc_key: 'key', gsc_property: 'property' } as any, fake), { gsc: 1, gscPage: 1, gscSite: 1, bing: 0 }); }
  finally { if (oldKey !== undefined) process.env.BING_WEBMASTER_API_KEY = oldKey; }
  assert.deepEqual(db.prepare("SELECT source, query, page FROM metrics WHERE date != '2000-01-01' ORDER BY source").all().map((r) => ({ ...r })), [{ source: 'gsc', query: 'term', page: 'url' }, { source: 'gsc_page', query: '', page: 'url' }, { source: 'gsc_site', query: '', page: '' }]);
  db.close();
  const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
  assert.deepEqual(calls.map((c) => [c.from, c.to, c.dimensions]), [[day(9), day(2), ['date', 'query', 'page']], [day(486), day(2), ['date', 'page']], [day(9), day(2), ['date']]]);
});
