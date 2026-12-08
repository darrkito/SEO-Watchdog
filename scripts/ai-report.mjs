import { chromium } from 'playwright';
import { checkReport, parseGsc, parseBing } from './ai-report-parse.mjs';
const [source, resource] = process.argv.slice(2), profile = process.env.AI_REPORT_PROFILE || '/home/darrkito/.gsc-indexer/gsc-profile';
async function main() {
  if (!['gsc', 'bing'].includes(source) || !resource || process.argv.length !== 4) throw new Error('Usage: node scripts/ai-report.mjs <gsc|bing> <resource>');
  let ctx; try { ctx = await chromium.launchPersistentContext(profile, { headless: true, ignoreDefaultArgs: ['--enable-automation'], args: ['--disable-blink-features=AutomationControlled'], userAgent: 'Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36', viewport: { width: 1280, height: 900 } }); }
  catch (e) { if (/singleton|profile.*in use|user data directory is already in use|processsingleton/i.test(String(e))) throw new Error('browser profile is in use'); throw e; }
  try {
    await ctx.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); });
    const page = ctx.pages()[0] || await ctx.newPage(), url = source === 'gsc' ? `https://search.google.com/search-console/performance/search-analytics/ai?num_of_days=28&resource_id=${encodeURIComponent(resource)}` : `https://www.bing.com/webmasters/aiperformance?siteUrl=${encodeURIComponent(resource)}`;
    try { await page.goto(url, { waitUntil: 'domcontentloaded', timeout: source === 'gsc' ? 60000 : 30000 }); } catch { /* Bing's SPA can time out after navigation */ }
    const read = async () => { const text = await page.innerText('body').catch(() => ''); checkReport(source, page.url(), text, resource); return text; };
    const parse = source === 'gsc' ? parseGsc : parseBing; let body = '', result;
    for (let i = 0; i < 30; i++) { body = await read(); try { result = parse(body); if (source === 'gsc' && !/Páginas principales|No hay datos|no se han encontrado datos|sin datos/i.test(body)) { result = null; throw new Error('report did not load'); } break; } catch (e) { if (e.message !== 'report did not load') throw e; } await page.waitForTimeout(2000); }
    if (!result) throw new Error('report did not load');
    if (source === 'gsc') { try { await page.locator('[role="listbox"][aria-label="Número de filas por página"]:visible').last().click({ timeout: 5000 }); await page.waitForTimeout(1500); await page.locator('[role="option"]:visible').filter({ hasText: /^500$/ }).last().click({ timeout: 5000 }); await page.waitForTimeout(3000); } catch { /* best effort */ } }
    else if (!/no data available/i.test(body)) { await page.getByText('Pages', { exact: true }).first().click({ timeout: 10000 }); for (let i = 0; i < 8; i++) { body = await read(); if (/results found|no data available/i.test(body)) break; await page.waitForTimeout(1500); } if (!/results found|no data available/i.test(body)) throw new Error('report did not load'); }
    if (source === 'gsc') {
      await page.mouse.move(0, 0);
      let previous;
      for (let i = 0; i < 10; i++) {
        body = await read(); result = parse(body);
        const current = `${result.pages.length}:${body.match(/\b[\d.,]+\s*[-–]\s*[\d.,]+\s+de\s+[\d.,]+/i)?.[0] ?? ''}`;
        if (current === previous) break;
        previous = current;
        if (i < 9) await page.waitForTimeout(2000);
      }
      return result;
    }
    return parse(await read());
  } finally { await ctx.close(); }
}
try { console.log(JSON.stringify(await main())); } catch (e) { console.error(e.message); process.exitCode = 1; }
