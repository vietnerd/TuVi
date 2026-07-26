'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { recordAdminRead } = require('./adminAuditService');

test('recordAdminRead stores only minimal audit metadata', async () => {
  let path;
  let value;
  const db = {
    collection(name) {
      assert.equal(name, 'admin_audit_logs');
      return { doc(id) { path = id; return { create: async data => { value = data; } }; } };
    },
  };
  const now = new Date('2026-07-18T12:00:00.000Z');
  await recordAdminRead(db, {
    adminUid: 'admin-1', action: 'customer.lookup', targetUid: 'user-1', now,
    generateId: () => 'audit-1',
  });
  assert.equal(path, 'audit-1');
  assert.deepEqual(value, { adminUid: 'admin-1', action: 'customer.lookup', targetUid: 'user-1', createdAt: now });
  assert.equal('email' in value, false);
});
