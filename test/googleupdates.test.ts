import test from 'node:test';
import assert from 'node:assert/strict';
import { rankingUpdates, fetchRankingUpdates } from '../src/agents/googleupdates.ts';

test('ranking updates include open and recently ended valid incidents', async () => {
  const now = new Date('2026-12-08T00:00:00Z');
  const item = (name: string, end: unknown, service = 'Ranking') => ({ service_name: service, external_desc: name, begin: '2026-11-01T00:00:00Z', end });
  const open = { service_name: 'Ranking', external_desc: 'open', begin: '2026-11-24T15:02:00+00:00' };
  assert.deepEqual(rankingUpdates([open, item('open null', null), item('recent', '2026-12-05T00:00:00Z'), item('old', '2026-11-18T00:00:00Z'), item('other', null, 'Crawling'), item('bad', 42)], now), [
    { name: 'open', began: open.begin, ended: null },
    { name: 'open null', began: '2026-11-01T00:00:00Z', ended: null },
    { name: 'recent', began: '2026-11-01T00:00:00Z', ended: '2026-12-05T00:00:00Z' },
  ]);
  assert.equal(await fetchRankingUpdates((async () => { throw new Error('offline'); }) as typeof fetch), null);
});
