'use strict';

const crypto = require('node:crypto');

// Admin data reads contain personal and billing information. Keep a small,
// append-only trail without recording the searched email or returned data.
async function recordAdminRead(db, { adminUid, action, targetUid = null, now = new Date(), generateId = crypto.randomUUID }) {
  if (!adminUid || !action) throw new Error('INVALID_ADMIN_AUDIT_EVENT');
  await db.collection('admin_audit_logs').doc(generateId()).create({
    adminUid,
    action,
    targetUid,
    createdAt: now,
  });
}

module.exports = { recordAdminRead };
