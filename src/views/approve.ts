import { autoBlockers, autoSettings } from '../agents/auto.ts';
import type { DatabaseSync } from 'node:sqlite';
import { h, layout, ago, type Html } from '../html.ts';
import { addedBlocks } from '../agents/agents.ts';
import { pathAllowed } from '../agents/sites.ts';
import { agentSites, cfgOf, inFlight, SCHEDULE } from '../agents/scheduler.ts';
import { draftWarnings } from '../agents/warnings.ts';

type Block = { kind: 'heading' | 'text'; text: string };
export function readableDiff(diff: string, skipPaths: string[] = []): { file: string; blocks: Block[] }[] {
  const chunks = diff.split(/^diff --git /m).slice(1);
  const sources = chunks.map(chunk => chunk.match(/^a\/.*? b\/(.+)$/m)?.[1] ?? '').filter(file => /\.(?:py|ts|mdx)$/i.test(file));
  const parse = (filtered: boolean) => chunks.flatMap(chunk => {
    const file = chunk.match(/^a\/.*? b\/(.+)$/m)?.[1];
    if (!file || pathAllowed(skipPaths, file) || /(?:^|\/)(?:node_modules|dist|build)\/|(?:lock\.(?:json|ya?ml)|\.map|\.lock)$/i.test(file) || /^(?:Binary files|GIT binary patch)/m.test(chunk)) return [];
    if (filtered && (/\.(?:json|xml|txt|js)$/i.test(file) || (/\.(?:html|md)$/i.test(file) && sources.some(source => source.split('/').pop()?.replace(/\.(?:py|ts|mdx)$/i, '') === file.split('/').pop()?.replace(/\.(?:html|md)$/i, ''))))) return [];
    const blocks: Block[] = [];
    for (let line of addedBlocks(chunk)) {
      line = line.trim().replace(/^[-*]\s+/, '');
      if (!line || /^(?:import |export |from |---$|\+\+\+|@@)/.test(line)) continue;
      let kind: Block['kind'] = 'text';
      const heading = line.match(/^#{1,6}\s+(.+)/) || line.match(/<h[1-6][^>]*>(.*?)<\/h[1-6]>/i);
      if (heading) { kind = 'heading'; line = heading[1]; }
      const field = line.match(/^["']?([\w.-]+)["']?\s*:\s*(.*)$/);
      if (field) {
        const key = field[1].toLowerCase();
        if (/^(?:slug|stage|cat|category|date|updated|updateddate|datemodified|modifiedat|publishedat|image|imageurl|imagepath|cover|coverimage|ogimage)$/.test(key)) continue;
        line = field[2];
        if (/^(?:title|h1|description|desc)$/.test(key)) line = `${/^(?:title|h1)$/.test(key) ? 'Title' : 'Description'}: ${line.replace(/^["'`]+/, '')}`;
      }
      line = line.replace(/<[^>]*>/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_~`]/g, '').replace(/\\["']/g, "'").replace(/^["']+|["',;]+$/g, '').trim();
      if (!/[\p{L}\p{N}]/u.test(line) || /^[\w.]+\s*[({\[=]/.test(line) || (/^(?:https?:\/\/\S+|\d{4}-\d{2}-\d{2})$/iu.test(line) || (kind !== 'heading' && /^[\w./-]+$/iu.test(line))) || /\.(?:png|jpe?g|webp|svg|gif)(?:[?#].*)?$/i.test(line)) continue;
      blocks.push({ kind, text: line });
    }
    return blocks.length ? [{ file, blocks }] : [];
  });
  const preferred = parse(true);
  return preferred.length ? preferred : parse(false);
}
export function approvalCard(db: DatabaseSync, a: any, siteName?: string): Html {
  let p: any = {}; try { p = JSON.parse(a.payload_json) || {}; } catch {}
  if (!p || typeof p !== 'object' || Array.isArray(p)) p = {};
  if (!Array.isArray(p.files)) p.files = []; if (!Array.isArray(p.claims)) p.claims = [];
  if (p.hybrid && !Array.isArray(p.hybrid.reviewNotes)) p.hybrid.reviewNotes = [];
  const site = db && agentSites(db).find(s => s.id === a.site_id), cfg = site && cfgOf(site), content = readableDiff(a.diff ?? '', cfg?.derivedPaths ?? []);
  const newPosts = db && a.kind === 'post' && String(a.title).startsWith('New post:') ? (db.prepare("SELECT COUNT(*) n FROM approvals WHERE site_id = ? AND kind = 'post' AND status = 'published' AND title LIKE 'New post:%' AND datetime(decided_at) >= datetime('now', '-7 days')").get(a.site_id) as { n: number }).n : null;
  const all = content.flatMap(x => x.blocks), first: Block[] = [], rest: Block[] = []; let n = 0;
  for (const b of all) { if (n >= 600) rest.push(b); else if (n + b.text.length > 600) { const cut = 600 - n; first.push({ ...b, text: b.text.slice(0, cut) }); rest.push({ ...b, text: b.text.slice(cut) }); } else first.push(b); n += b.text.length; }
  const render = (blocks: Block[]) => blocks.map(b => b.kind === 'heading' ? h`<h4>${b.text}</h4>` : h`<p>${b.text}</p>`);
  const warnings = db ? draftWarnings(db, a) : [];
  let autoInfo: Html | string = '';
  if (db && autoSettings(db, a.site_id).mode === 'auto') {
    if (p.autoAt && Number.isFinite(Date.parse(p.autoAt))) { const when = new Date(p.autoAt), mins = Math.max(0, Math.ceil((+when - Date.now()) / 60000)), time = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Mexico_City', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(when); autoInfo = h`<div class="banner info">Publishes automatically ${mins ? `in ${Math.floor(mins / 60) ? `${Math.floor(mins / 60)} h${mins % 60 ? ` ${mins % 60} min` : ''}` : `${mins} min`}` : 'now'} (${time} Mexico City)<form method="post" action="/agents/auto-cancel"><input type="hidden" name="id" value="${a.id}"><button class="btn">Cancel, I'll decide</button></form></div>`; }
    else { let reasons: string[]; try { reasons = p.autoCancelled ? ['Automatic publishing was cancelled.'] : autoBlockers(db, a, undefined); } catch { reasons = ['This draft could not be checked.']; } const remaining = reasons.filter(reason => !warnings.includes(reason)); if (remaining.length) autoInfo = h`<div class="banner info">Waits for you: ${remaining.join(' ')}</div>`; else if (!warnings.length) autoInfo = h`<div class="banner info">Will be scheduled within a minute.</div>`; }
  }
  const type = a.kind === 'post' ? String(a.title).startsWith('New post:') ? 'New post' : 'Update' : a.kind === 'fix' ? 'Fix' : 'Page';
  return h`<div class="card" id="approval-${a.id}" style="margin-bottom:12px"><div class="row"><h3>${a.title}</h3><span class="muted small">${siteName ?? cfg?.label ?? ''} · ${type} · ${ago(a.created_at)}</span></div>
    ${autoInfo}
    ${newPosts !== null ? h`<p class="small muted">${newPosts} new posts published on this site in the last 7 days.</p>` : ''}
    ${warnings.map(w => h`<div class="banner warn">${w}</div>`)}
    ${all.length ? h`${render(first)}${rest.length ? h`<details><summary>Read all</summary>${render(rest)}</details>` : ''}` : h`<pre style="white-space:pre-wrap;overflow-wrap:anywhere">${a.diff ?? ''}</pre>`}
    <details><summary>Details and raw diff</summary>${p.urls?.[0] ? h`<p>Live page: <a href="${p.urls[0]}" target="_blank" rel="noopener">${p.urls[0]}</a></p>` : ''}${p.publishAt ? h`<p>Scheduled: ${p.publishAt}</p>` : ''}<p>Files: ${(p.files ?? []).join(', ')}</p>${p.hybrid ? h`<p>Built in hybrid mode: ${p.hybrid.plans} plan, ${p.hybrid.executions} Codex run(s), ${p.hybrid.reviews} review(s), ${p.hybrid.rounds} extra round(s).</p>${p.hybrid.analysis ? h`<p>${p.hybrid.analysis}</p>` : ''}` : ''}${p.claims?.length ? h`<p>Facts relied on:</p><ul>${p.claims.map((c: any) => h`<li>${c.claim} · ${c.source}</li>`)}</ul>` : ''}${p.hybrid?.reviewNotes?.length ? h`<p>Claude's review notes:</p><ul>${p.hybrid.reviewNotes.map((x: string) => h`<li>${x}</li>`)}</ul>` : ''}<pre style="overflow-x:auto;white-space:pre-wrap">${a.diff ?? ''}</pre></details>
    <div class="row" style="justify-content:flex-start;margin-top:8px"><form method="post" action="/agents/decide"><input type="hidden" name="id" value="${a.id}"><input type="hidden" name="action" value="approve"><button class="btn primary">Approve and publish</button></form><form method="post" action="/agents/decide"><input type="hidden" name="id" value="${a.id}"><input type="hidden" name="action" value="reject"><button class="btn">Reject</button></form></div></div>`;
}
export function safeControl(db: DatabaseSync, pending: any[]): Html | '' {
  const classified = pending.map(a => ({ a, warnings: draftWarnings(db, a) })), safe = classified.filter(x => !x.warnings.length), excluded = classified.filter(x => x.warnings.length);
  return safe.length < 2 ? '' : h`<details class="card"><summary>Publish all safe (${safe.length})</summary><p>Will be published:</p><ul>${safe.map(x => h`<li>${x.a.title}</li>`)}</ul>${excluded.length ? h`<p>Left out:</p><ul>${excluded.map(x => h`<li>${x.a.title}: ${x.warnings.join(' ')}</li>`)}</ul>` : ''}<form method="post" action="/agents/approve-safe">${safe.map(x => h`<input type="hidden" name="id" value="${x.a.id}">`)}<button class="btn primary">Confirm publish all safe</button></form></details>`;
}
export function approvePage(db: DatabaseSync, msg?: { error?: string; ok?: string }): string {
  const pending = db.prepare("SELECT * FROM approvals WHERE status = 'pending' ORDER BY id DESC").all() as any[], writer = SCHEDULE.find(s => s.agent === 'writer')!, days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const now = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Mexico_City', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()), day = days.indexOf(now.find(x => x.type === 'weekday')!.value), time = `${now.find(x => x.type === 'hour')!.value}:${now.find(x => x.type === 'minute')!.value}`;
  const next = Array.from({ length: 8 }, (_, i) => (day + i) % 7).find((d, i) => writer.days.includes(d) && (i > 0 || time < writer.at))!;
  return layout('Approve', h`<h1>Approve</h1>${msg?.error ? h`<div class="banner warn">${msg.error}</div>` : ''}${msg?.ok ? h`<div class="banner info">${msg.ok}</div>` : ''}${safeControl(db, pending)}${pending.length ? pending.map(a => approvalCard(db, a)) : h`<div class="card empty">Nothing to approve. The writer runs next on ${days[next]} at ${writer.at} (Mexico City).</div>`}`, { refresh: inFlight().length ? 6 : undefined });
}
