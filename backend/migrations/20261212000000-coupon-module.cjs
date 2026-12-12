// Coupon module: one coupon system for the online store and the counter. Data only, nothing removed, safe to run twice.
//   1. Permission rows coupons.view/create/edit/delete/approve/export. Coupons used to sit under cms.*; every role that held a
//      cms.<action> permission gets coupons.<action>, so nobody loses access. Admin has everything by being Admin.
//   2. Existing coupons: name = code, kind = general, channels = ONLINE (they were online only), allowCombination = stackable,
//      restoration rules at their defaults (cancel gives the use back, a refund does not).
//   3. New collections with their indexes: coupon_customers, coupon_usage, coupon_audit_logs.
//   4. The old redemption log (coupon_uses) is copied into coupon_usage as redeemed online uses, and each customer's count
//      into coupon_customers, so per-customer limits keep counting what was already used.
const ACTIONS = ['view', 'create', 'edit', 'delete', 'approve', 'export'];

module.exports = {
  async up(db) {
    const now = new Date();
    const perms = db.collection('permissions');
    for (const action of ACTIONS) {
      const key = `coupons.${action}`;
      if (!(await perms.findOne({ key }))) await perms.insertOne({ key, module: 'coupons', action, createdAt: now, updatedAt: now, version: 0 });
    }
    const rp = db.collection('role_permissions');
    for (const action of ACTIONS) {
      const holders = await rp.find({ key: `cms.${action}` }).toArray();
      for (const h of holders) await rp.updateOne({ roleId: h.roleId, key: `coupons.${action}` }, { $setOnInsert: { roleId: h.roleId, key: `coupons.${action}`, createdAt: now, updatedAt: now, version: 0 } }, { upsert: true });
    }

    const coupons = db.collection('coupons');
    await coupons.updateMany({ kind: { $exists: false } }, { $set: { kind: 'general' } });
    await coupons.updateMany({ channels: { $exists: false } }, { $set: { channels: ['ONLINE'] } });
    await coupons.updateMany({ restoreOnCancel: { $exists: false } }, { $set: { restoreOnCancel: true, restoreOnRefund: false } });
    await coupons.updateMany({ includeVariantIds: { $exists: false } }, { $set: { includeVariantIds: [], excludeVariantIds: [] } });
    for (const c of await coupons.find({ $or: [{ name: { $exists: false } }, { allowCombination: { $exists: false } }] }).toArray()) {
      await coupons.updateOne({ _id: c._id }, { $set: { name: c.name || c.code, allowCombination: !!c.stackable, description: c.description ?? '' } });
    }

    const make = async (name, indexes) => { await db.createCollection(name).catch(() => undefined); for (const [spec, opts] of indexes) await db.collection(name).createIndex(spec, opts ?? {}); };
    await make('coupons', [[{ code: 1 }, { unique: true }], [{ kind: 1, active: 1 }], [{ active: 1, startsAt: 1, endsAt: 1 }], [{ createdAt: -1 }]]);
    await make('coupon_customers', [[{ couponId: 1, customerId: 1 }, { unique: true }], [{ customerId: 1, assigned: 1 }], [{ couponId: 1, assigned: 1 }]]);
    await make('coupon_usage', [[{ couponId: 1, status: 1 }], [{ couponId: 1, customerId: 1, status: 1 }], [{ customerId: 1, createdAt: -1 }], [{ billId: 1 }], [{ orderNumber: 1 }, { sparse: true }], [{ channel: 1, createdAt: -1 }], [{ status: 1, createdAt: -1 }], [{ createdAt: -1 }]]);
    await make('coupon_audit_logs', [[{ couponId: 1, createdAt: -1 }], [{ action: 1, createdAt: -1 }], [{ createdAt: -1 }]]);

    // the old log -> coupon_usage (once: rows carry legacyUseId) and per-customer counts
    const usage = db.collection('coupon_usage');
    const old = await db.collection('coupon_uses').find({}).toArray();
    for (const u of old) {
      if (await usage.findOne({ legacyUseId: u._id })) continue;
      const c = await coupons.findOne({ _id: u.couponId }); if (!c) continue;
      const o = u.orderId ? await db.collection('online_orders').findOne({ _id: u.orderId }) : null;
      const cust = u.customerId ? await db.collection('customers').findOne({ _id: u.customerId }) : null;
      const cancelled = o && ['cancelled', 'refunded'].includes(o.status);
      await usage.insertOne({
        legacyUseId: u._id, couponId: c._id, code: c.code, couponName: c.name || c.code, kind: c.kind || 'general', channel: 'ONLINE',
        customerId: u.customerId, customerName: cust ? cust.name : '', customerMobile: cust ? cust.mobile : '',
        orderId: u.orderId, orderNumber: o ? o.orderNumber : undefined, billId: o ? o.invoiceId : undefined, invoiceNumber: o ? o.invoiceNumber : undefined, storeId: o ? o.storeId : undefined,
        discount: o ? (o.couponDiscount || 0) : 0, grossAmount: o ? (o.subtotal || 0) : 0, orderAmount: o ? (o.total || 0) : 0,
        status: 'redeemed', redeemedAt: u.at || now, closedAt: null, createdAt: u.at || now, updatedAt: now, version: 0,
        ...(cancelled ? { note: 'Order later cancelled; the first version did not give coupon uses back' } : {}),
      });
      if (u.customerId) await db.collection('coupon_customers').updateOne({ couponId: c._id, customerId: u.customerId }, { $inc: { usedCount: 1 }, $setOnInsert: { assigned: false, usageLimit: 0, createdAt: now, updatedAt: now, version: 0 } }, { upsert: true });
    }
  },
  // Coupons and their usage are business records; nothing is dropped.
  async down() {},
};
