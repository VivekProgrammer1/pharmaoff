import test from 'node:test';
import assert from 'node:assert';
import { db } from './db.js';

test('Database Operations - Inventory & Sync Queue Unit Tests', async (t) => {

  await t.test('getInventory should return seeded medicines', () => {
    const inventory = db.getInventory();
    assert.ok(Array.isArray(inventory), 'Inventory should be an array');
    assert.ok(inventory.length >= 5, 'Inventory should contain at least 5 seeded items');
    
    const paracetamol = inventory.find(i => i.id === 'MED-001');
    assert.ok(paracetamol, 'MED-001 should exist in inventory');
    assert.strictEqual(paracetamol.name, 'Paracetamol 500mg');
  });

  await t.test('adjustInventory should update stock levels correctly', () => {
    const item = db.getInventory().find(i => i.id === 'MED-001');
    const originalStock = item.stock;
    
    // Add stock
    const restockedItem = db.adjustInventory('MED-001', 50);
    assert.strictEqual(restockedItem.stock, originalStock + 50, 'Stock should increase by 50');
    
    // Deduct stock
    const deductedItem = db.adjustInventory('MED-001', -20);
    assert.strictEqual(deductedItem.stock, originalStock + 30, 'Stock should decrease by 20');
  });

  await t.test('addToQueue and updateQueueItem should manage queue state', () => {
    const actionType = 'CREATE_ORDER';
    const payload = { id: 'ORD-TEST-999', customer_name: 'Test Pharmacy', items: [] };
    
    // Add to queue
    const queuedItem = db.addToQueue(actionType, payload);
    assert.ok(queuedItem.id, 'Queued item should receive an ID');
    assert.strictEqual(queuedItem.action_type, actionType);
    assert.strictEqual(queuedItem.status, 'pending');
    
    // Update queue status with failure reason
    db.updateQueueItem(queuedItem.id, 'failed', 1, 'Simulated connection failure');
    
    const queue = db.getQueue();
    const updatedItem = queue.find(q => q.id === queuedItem.id);
    assert.ok(updatedItem, 'Updated item should remain in queue');
    assert.strictEqual(updatedItem.status, 'failed');
    assert.strictEqual(updatedItem.attempts, 1);
    assert.strictEqual(updatedItem.failure_reason, 'Simulated connection failure');
    
    // Remove from queue
    db.removeQueueItems([queuedItem.id]);
    const finalQueue = db.getQueue();
    const removedItem = finalQueue.find(q => q.id === queuedItem.id);
    assert.strictEqual(removedItem, undefined, 'Item should be successfully purged from queue');
  });
});
