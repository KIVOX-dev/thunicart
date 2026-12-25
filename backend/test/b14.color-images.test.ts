import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTest, type TestCtx } from './helpers';
import { fixtures, type Fx } from './b2.helpers';

/** Photos per colour: saved on the item, limited to 7 per colour and 1 MB per photo, and shown per colour on the storefront. */
let t: TestCtx; let fx: Fx;
beforeAll(async () => { t = await setupTest(); fx = await fixtures(t); });
afterAll(async () => { await t.close(); });

describe('photos per colour', () => {
  it('saves colour photos on the item and refuses more than 7 for one colour', async () => {
    const colorImages = { Blue: ['images/products/a.png', 'images/products/b.png'], Red: ['images/products/c.png'] };
    const r = await t.api('PUT', `/api/v1/items/${fx.tee.itemId}`, { token: t.adminToken, body: { images: ['images/products/main.png'], colorImages, showOnWebsite: true } });
    expect(r.status).toBe(200);
    expect(r.body.colorImages).toEqual(colorImages);
    const tooMany = await t.api('PUT', `/api/v1/items/${fx.tee.itemId}`, { token: t.adminToken, body: { colorImages: { Blue: Array.from({ length: 8 }, (_, i) => `images/products/${i}.png`) } } });
    expect(tooMany.status).toBe(400);
  });

  it('a product photo upload over 1 MB is refused; 1 MB is fine', async () => {
    const ask = (size: number) => t.api('POST', '/api/v1/uploads/presign', { token: t.adminToken, body: { purpose: 'product_image', filename: 'front.jpg', contentType: 'image/jpeg', size } });
    const okR = await ask(1024 * 1024);
    expect(okR.status).toBe(201); expect(okR.body.key).toMatch(/^images\/products\//); expect(okR.body.maxBytes).toBe(1024 * 1024);
    expect((await ask(1024 * 1024 + 1)).status).toBe(400);
  });

  it('the store and the storefront product carry per-colour photos and real swatch colours', async () => {
    const slug = (await t.api('GET', `/api/v1/items/${fx.tee.itemId}`, { token: t.adminToken })).body.slug;
    const store = await t.api('GET', `/api/v1/store/products/${slug}`);
    expect(store.body.colorImages.Blue).toHaveLength(2);
    const shop = await t.api('GET', `/shop/api/v1/catalog/products/${slug}`);
    expect(shop.status).toBe(200);
    expect(shop.body.colorImages.Blue).toEqual([expect.stringMatching(/\/media\/images\/products\/a\.png$/), expect.stringMatching(/\/media\/images\/products\/b\.png$/)]);
    expect(shop.body.colorImages.Red).toHaveLength(1);
    const hex = Object.fromEntries(shop.body.colors.map((c: any) => [c.name, c.hex]));
    expect(hex.Blue).toBe('#2F5DA8'); // the fixture tee comes in Blue only
  });

  it('home: categories carry a real product photo, and the best online coupon is offered for the ticket strip', async () => {
    await t.api('POST', '/api/v1/coupons', { token: t.adminToken, body: { code: 'SAVE50', name: 'Save 50', type: 'flat', value: 5000, kind: 'general', channels: ['ONLINE'], active: true }, headers: { 'idempotency-key': `k-${Date.now()}` } });
    // The tee goes into "Bra", one of the storefront's departments (Innerwear), so it shows on the home page with its photo.
    const cat = await t.api('POST', '/api/v1/categories', { token: t.adminToken, body: { name: 'Bra' } });
    expect([200, 201]).toContain(cat.status);
    await t.api('PUT', `/api/v1/items/${fx.tee.itemId}`, { token: t.adminToken, body: { categoryId: cat.body.id } });
    const h = (await t.api('GET', '/shop/api/v1/cms/home')).body;
    expect(h.coupon).toMatchObject({ code: 'SAVE50', label: 'Flat ₹50 off' });
    const withPhoto = h.categories.flatMap((c: any) => [c.image, ...c.children.map((k: any) => k.image)]).filter((u: string | null) => u && /\/media\/images\/products\//.test(u));
    expect(withPhoto.length).toBeGreaterThan(0); // the tee has images/products/main.png from the first test
  });

  it('one size chart per product: 1 MB at most, and the storefront gets its link', async () => {
    const ask = (size: number) => t.api('POST', '/api/v1/uploads/presign', { token: t.adminToken, body: { purpose: 'size_chart', filename: 'chart.png', contentType: 'image/png', size } });
    expect((await ask(1024 * 1024)).status).toBe(201);
    expect((await ask(1024 * 1024 + 1)).status).toBe(400);
    const r = await t.api('PUT', `/api/v1/items/${fx.tee.itemId}`, { token: t.adminToken, body: { sizeChart: 'size-charts/2026/12/abc-chart.png', showOnWebsite: true } });
    expect(r.status).toBe(200);
    const shop = await t.api('GET', `/shop/api/v1/catalog/products/${r.body.slug}`);
    expect(shop.body.sizeChartImage).toMatch(/\/media\/size-charts\/2026\/12\/abc-chart\.png$/);
    expect((await t.api('GET', '/media/imports/secret.xlsx')).status).toBe(404); // only photos and size charts are served
  });
});
