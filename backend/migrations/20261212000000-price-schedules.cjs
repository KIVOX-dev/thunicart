// Selling price schedules: the permission rows (pricing.view/create/edit/delete/approve/export), the collections with their indexes,
// and the default settings (daily reset 23:59, Asia/Kolkata, no overlapping temporary prices).
// Admin gets every permission by being Admin; other roles get none until an Admin ticks them under Users, Roles.
// Nothing about existing prices changes: MRP, selling and offer prices stay as they are, and no product gets a temporary price.
const ACTIONS = ['view', 'create', 'edit', 'delete', 'approve', 'export'];

module.exports = {
  async up(db) {
    const perms = db.collection('permissions');
    for (const action of ACTIONS) {
      const key = `pricing.${action}`;
      if (!(await perms.findOne({ key }))) { const now = new Date(); await perms.insertOne({ key, module: 'pricing', action, createdAt: now, updatedAt: now, version: 0 }); }
    }
    const make = async (name, indexes) => { await db.createCollection(name).catch(() => undefined); for (const [spec, opts] of indexes) await db.collection(name).createIndex(spec, opts ?? {}); };
    await make('price_schedules', [[{ scheduleNo: 1 }, { unique: true }], [{ status: 1, startAt: 1 }], [{ status: 1, endAt: 1 }], [{ variantId: 1, status: 1, startAt: 1 }], [{ createdAt: -1 }]]);
    await make('price_history', [[{ variantId: 1, at: -1 }], [{ scheduleId: 1, at: -1 }], [{ at: -1 }]]);
    await make('price_counters', [[{ key: 1 }, { unique: true }]]);
    await make('scheduler_leases', [[{ name: 1 }, { unique: true }]]);
    await db.collection('variants').createIndex({ 'priceWindows.endAt': 1 });
    await db.collection('app_settings').updateOne({ singleKey: 'main', pricing: { $exists: false } }, { $set: { pricing: { dailyResetTime: '23:59', timezone: 'Asia/Kolkata', allowOverlapByPriority: false } } });
  },
  // Price history is a business record; nothing is dropped.
  async down() {},
};
