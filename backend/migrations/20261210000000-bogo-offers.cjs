// BOGO offers: the permission rows (bogo.view/create/edit/delete/approve/export) and the collections with their indexes.
// Admin gets every permission by being Admin; other roles get none until an Admin ticks them under Users, Roles.
const ACTIONS = ['view', 'create', 'edit', 'delete', 'approve', 'export'];

module.exports = {
  async up(db) {
    const perms = db.collection('permissions');
    for (const action of ACTIONS) {
      const key = `bogo.${action}`;
      if (!(await perms.findOne({ key }))) { const now = new Date(); await perms.insertOne({ key, module: 'bogo', action, createdAt: now, updatedAt: now, version: 0 }); }
    }
    const make = async (name, indexes) => { await db.createCollection(name).catch(() => undefined); for (const [spec, opts] of indexes) await db.collection(name).createIndex(spec, opts ?? {}); };
    await make('bogo_offers', [[{ offerId: 1 }, { unique: true }], [{ status: 1, startAt: 1, endAt: 1 }], [{ channels: 1, status: 1 }], [{ 'buy.variantIds': 1 }], [{ 'free.items.variantId': 1 }], [{ deletedAt: 1, createdAt: -1 }]]);
    await make('bogo_offer_usage', [[{ offerId: 1, customerId: 1, status: 1 }], [{ billId: 1 }], [{ orderNumber: 1 }, { sparse: true }], [{ createdAt: -1 }], [{ channel: 1, createdAt: -1 }]]);
    await make('bogo_free_product_movements', [[{ offerId: 1, createdAt: -1 }], [{ variantId: 1 }], [{ docNumber: 1 }]]);
    await make('bogo_offer_audit_logs', [[{ offerId: 1, createdAt: -1 }], [{ createdAt: -1 }]]);
    await make('bogo_counters', [[{ key: 1 }, { unique: true }]]);
  },
  // Offers and their history are business records; nothing is dropped.
  async down() {},
};
