'use strict';

const crypto = require('node:crypto');

// Admin data reads and Super Admin mutations are recorded in an append-only
// trail without recording searched emails or sensitive billing payloads.
async function recordAdminRead(db, { adminUid, action, targetUid = null, detail = null, now = new Date(), generateId = crypto.randomUUID }) {
  if (!adminUid || !action) throw new Error('INVALID_ADMIN_AUDIT_EVENT');
  const entry = {
    adminUid,
    action,
    targetUid,
    createdAt: now,
  };
  if (detail && typeof detail === 'object') entry.detail = detail;
  await db.collection('admin_audit_logs').doc(generateId()).create(entry);
}

module.exports = { recordAdminRead };
