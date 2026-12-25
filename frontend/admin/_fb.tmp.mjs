import { chromium, devices } from '@playwright/test';
const b = await chromium.launch(); const ctx = await b.newContext(devices['Pixel 7']); const page = await ctx.newPage();
const slug = '/p/prithivi-prency-padded-wire-free-bra-10brprprblk30b';
await page.goto('http://localhost:3123' + slug, { waitUntil: 'networkidle' }); // warm the dev compile
await page.goto('http://localhost:3123/', { waitUntil: 'networkidle' }); await page.waitForTimeout(3000);
const card = page.locator('[data-testid="product-card"]').first(); await card.scrollIntoViewIfNeeded();
const box = await card.locator('div.relative.aspect-\\[3\\/4\\]').first().boundingBox();
const t0 = Date.now(); await page.touchscreen.tap(box.x + box.width * 0.3, box.y + box.height * 0.6);
await page.waitForSelector('[aria-label="Loading the product"], [data-testid="item-code"]', { timeout: 30000 });
const first = await page.evaluate(() => document.querySelector('[aria-label="Loading the product"]') ? 'loading screen' : 'product page');
console.log(`feedback after ${Date.now() - t0} ms: ${first}`);
await page.waitForSelector('[data-testid="item-code"]', { timeout: 30000 }); console.log(`product shown after ${Date.now() - t0} ms, url ${page.url().replace('http://localhost:3123', '')}`);
await b.close();
