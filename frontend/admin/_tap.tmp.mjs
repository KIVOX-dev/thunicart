import { chromium, devices } from '@playwright/test';
const b = await chromium.launch();
for (const [name, opts] of [['phone', devices['Pixel 7']], ['desktop', { viewport: { width: 1440, height: 900 } }]]) {
  const ctx = await b.newContext(opts); const page = await ctx.newPage();
  await page.goto('https://thunicart-frontend.vercel.app/', { waitUntil: 'networkidle' });
  const cards = page.locator('[data-testid="product-card"]');
  for (let i = 0; i < 3; i++) {
    const card = cards.nth(i); await card.scrollIntoViewIfNeeded();
    const frame = card.locator('div.relative.aspect-\\[3\\/4\\]').first();
    const box = await frame.boundingBox();
    const x = box.x + box.width * 0.3, y = box.y + box.height * 0.6;
    const top = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? `${e.tagName}.${(e.className || '').toString().slice(0, 50)} inLink=${!!e.closest('a')}` : 'none'; }, [x, y]);
    const before = page.url();
    if (name === 'phone') await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
    await page.waitForTimeout(2500);
    console.log(name, 'card', i, '| element at tap:', top, '| navigated:', page.url() !== before, page.url().replace('https://thunicart-frontend.vercel.app', ''));
    if (page.url() !== before) { await page.goBack({ waitUntil: 'networkidle' }); }
  }
  await ctx.close();
}
await b.close();
