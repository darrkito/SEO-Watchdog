// Playwright resolves from the parent folder's node_modules.
import { chromium } from 'playwright';
import { block, pairs, panel } from './clarity-parse.mjs';

const project = process.argv[2], profile = process.env.CLARITY_PROFILE || '/home/darrkito/Luvory AI Agent/Luvory Docs/clarity_chrome_profile';
async function main() {
  if (!project || !/^[a-zA-Z0-9]+$/.test(project) || process.argv.length !== 3) throw new Error('Usage: node scripts/clarity-snapshot.mjs <clarityProjectId>');
  let ctx;
  try { ctx = await chromium.launchPersistentContext(profile, { headless: true, viewport: { width: 1600, height: 2800 } }); }
  catch (e) { if (/singleton|profile.*in use|user data directory is already in use|processsingleton/i.test(String(e))) throw new Error('browser profile is in use'); throw e; }
  try {
    const page = await ctx.newPage(), windows = {};
    const read = async () => { const t = await page.evaluate(() => document.body?.innerText || ''); if (/your session has expired/i.test(t) || !new URL(page.url()).pathname.startsWith(`/projects/view/${project}/`)) throw new Error('Clarity login needed'); return t; };
    for (const days of [7, 30]) {
      const url = `https://clarity.microsoft.com/projects/view/${project}/dashboard?date=Last+${days}+days`;
      let loaded = false;
      for (let attempt = 0; attempt < 2 && !loaded; attempt++) {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
        const deadline = Date.now() + 60000;
        let body;
        do {
          body = await read();
          if (panel(body).sessions != null) { loaded = true; break; }
          await page.waitForTimeout(Math.min(1000, Math.max(0, deadline - Date.now())));
        } while (Date.now() < deadline);
        if (!loaded && /\b(?:log[ -]?in|sign[ -]?in)\b/i.test(`${page.url()}\n${body}`)) throw new Error('Clarity login needed');
      }
      if (!loaded) throw new Error('Clarity dashboard did not load');
      await page.waitForTimeout(3000);
      const all = panel(await read());
      await page.getByRole('tab', { name: 'Channel', exact: true }).click(); await page.waitForTimeout(2000);
      const channels = pairs(block(await read(), 'Referrer\nChannel\nCampaign\nSource', 'Browsers'));
      await page.getByRole('tab', { name: 'Source', exact: true }).click(); await page.waitForTimeout(2000);
      const sources = pairs(block(await read(), 'Referrer\nChannel\nCampaign\nSource', 'Browsers'));
      let chatgpt = { sessions: 0, events: {}, topPages: {} };
      if (Object.hasOwn(sources, 'ChatGPT')) {
        await page.getByText('ChatGPT', { exact: true }).first().click({ timeout: 8000 }); await page.waitForTimeout(7000);
        chatgpt = panel(await read());
        if (chatgpt.sessions == null) throw new Error('Clarity sessions cannot be read');
        if (Math.abs(chatgpt.sessions - sources.ChatGPT) > Math.max(2, sources.ChatGPT * 0.05)) throw new Error(`ChatGPT filter mismatch for ${days} days`);
      }
      windows[days] = { all, channels, sources, chatgpt };
    }
    return { project, windows };
  } finally { await ctx.close(); }
}
try { console.log(JSON.stringify(await main())); } catch (e) { console.error(e.message); process.exitCode = 1; }
