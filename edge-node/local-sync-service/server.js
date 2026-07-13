import express from 'express';
import cors from 'cors';
import http from 'http';
import crypto from 'node:crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { db, isSqlite } from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 5000;
const CLOUD_SYNC_URL = process.env.CLOUD_SYNC_URL || 'http://localhost:5001/api/cloud/sync';

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../local-ui')));

// Track simple in-memory metrics for Prometheus scraping
const metrics = {
  syncAttempts: 0,
  syncSuccesses: 0,
  lastSyncLatency: 0,
  networkTransitions: 0
};

// Logger middleware
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  next();
});

// --- API Endpoints ---

// Get local inventory
app.get('/api/inventory', (req, res) => {
  try {
    const inventory = db.getInventory();
    res.json(inventory);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Adjust stock (receipt of stock or manual adjustment)
app.post('/api/inventory/adjust', (req, res) => {
  const { id, amount } = req.body;
  if (!id || typeof amount !== 'number') {
    return res.status(400).json({ error: "Missing drug ID or amount (number)" });
  }
  try {
    const updated = db.adjustInventory(id, amount);
    if (!updated) {
      return res.status(404).json({ error: "Item not found in inventory" });
    }
    // Queue the adjustment action for cloud synchronization
    db.addToQueue('UPDATE_INVENTORY', { id, amount, last_updated: updated.last_updated });
    // Trigger sync automatically (non-blocking)
    performSync().catch(err => console.error("[Auto-Sync] Error running sync:", err.message));
    res.json({ message: "Stock adjusted locally", item: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get orders list
app.get('/api/orders', (req, res) => {
  try {
    const orders = db.getOrders();
    res.json(orders);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Place a new order locally (Offline-First)
app.post('/api/orders', (req, res) => {
  const { customer_name, items } = req.body;
  if (!customer_name || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: "Missing customer_name or items list" });
  }

  try {
    // Validate stock and prepare inventory adjustments
    const currentInventory = db.getInventory();
    for (const item of items) {
      const invItem = currentInventory.find(i => i.id === item.id);
      if (!invItem) {
        return res.status(400).json({ error: `Medicine ${item.id} not found in inventory` });
      }
      if (invItem.stock < item.qty) {
        return res.status(400).json({ error: `Insufficient stock for ${invItem.name}. Available: ${invItem.stock}, Requested: ${item.qty}` });
      }
    }

    // Deduct stock locally immediately
    for (const item of items) {
      db.adjustInventory(item.id, -item.qty);
    }

    // Create local order record
    const orderId = 'ORD-' + Math.random().toString(36).substr(2, 9).toUpperCase();
    const order = {
      id: orderId,
      customer_name,
      items,
      status: 'pending',
      created_at: new Date().toISOString()
    };
    db.createOrder(order);

    // Queue order for sync
    db.addToQueue('CREATE_ORDER', order);
    // Trigger sync automatically (non-blocking)
    performSync().catch(err => console.error("[Auto-Sync] Error running sync:", err.message));

    res.status(201).json({
      message: "Order placed successfully (buffered locally)",
      order
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get Sync & Queue Status
app.get('/api/sync/status', (req, res) => {
  try {
    const config = db.getConfig();
    const queue = db.getQueue();
    const pendingCount = queue.filter(q => q.status === 'pending' || q.status === 'failed').length;
    res.json({
      online: config.online,
      last_sync: config.last_sync || 'Never',
      pending_queue_count: pendingCount,
      database_type: isSqlite ? 'SQLite' : 'JSON Fallback'
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// User credentials registry with pre-hashed passwords
const OPERATORS_REGISTRY = {
  "operator1": crypto.createHash('sha256').update('securepass123').digest('hex'),
  "admin": crypto.createHash('sha256').update('adminpass456').digest('hex')
};

// VDI Operator Secure Login API
app.post('/api/auth/login', (req, res) => {
  const { username, passwordHash } = req.body;
  
  if (!username || !passwordHash) {
    return res.status(400).json({ error: "Access Denied: Missing username or password credentials." });
  }

  const storedHash = OPERATORS_REGISTRY[username];
  
  if (storedHash && storedHash === passwordHash) {
    const token = 'VDI-SES-' + crypto.randomBytes(16).toString('hex').toUpperCase();
    console.log(`[VDI Session] Secure session initiated for operator: ${username}`);
    return res.json({ success: true, token, username });
  }

  // Generic secure failure response to prevent credential enumeration
  console.warn(`[VDI Auth Failure] Unauthorized access attempt for user: ${username}`);
  return res.status(401).json({ error: "Access Denied: Invalid credentials." });
});

// Toggle network online/offline state (Simulator Control)
app.post('/api/sync/toggle', (req, res) => {
  const { online } = req.body;
  if (typeof online !== 'boolean') {
    return res.status(400).json({ error: "Missing online status (boolean)" });
  }
  try {
    const wasOnline = db.getConfig().online;
    db.updateConfig('online', online);
    metrics.networkTransitions++;
    console.log(`[Network Simulation] Connectivity switched to ${online ? 'ONLINE' : 'OFFLINE'}`);
    
    // Proactively trigger sync immediately upon connectivity restoration
    if (!wasOnline && online) {
      console.log(`[Network Simulation] Connectivity restored! Proactively triggering queue replay.`);
      performSync().catch(err => console.error("[Sync Restored] Error running sync:", err.message));
    }
    
    res.json({ message: `Network mode set to ${online ? 'ONLINE' : 'OFFLINE'}`, online });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Trigger sync manually
app.post('/api/sync/trigger', async (req, res) => {
  try {
    const simulateFail = req.query.simulate_fail === 'true';
    const result = await performSync(simulateFail);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Prometheus Metrics Endpoint ---
app.get('/metrics', (req, res) => {
  const config = db.getConfig();
  const queue = db.getQueue();
  const pendingCount = queue.filter(q => q.status === 'pending' || q.status === 'failed').length;
  const inventory = db.getInventory();

  let prometheusText = `
# HELP edge_online_status Connectivity status of the Edge node (1 = Online, 0 = Offline)
# TYPE edge_online_status gauge
edge_online_status ${config.online ? 1 : 0}

# HELP edge_sync_queue_depth Number of transactions waiting to be synchronized with the cloud
# TYPE edge_sync_queue_depth gauge
edge_sync_queue_depth ${pendingCount}

# HELP edge_sync_attempts_total Total background synchronization cycles run
# TYPE edge_sync_attempts_total counter
edge_sync_attempts_total ${metrics.syncAttempts}

# HELP edge_sync_success_total Total successful background synchronization runs
# TYPE edge_sync_success_total counter
edge_sync_success_total ${metrics.syncSuccesses}

# HELP edge_sync_latency_seconds Duration of the last sync request in seconds
# TYPE edge_sync_latency_seconds gauge
edge_sync_latency_seconds ${metrics.lastSyncLatency / 1000}

# HELP edge_network_transitions_total Number of network state toggles (online/offline)
# TYPE edge_network_transitions_total counter
edge_network_transitions_total ${metrics.networkTransitions}
`;

  // Append inventory stock metrics
  prometheusText += `\n# HELP edge_inventory_stock Current stock levels at the Edge node\n# TYPE edge_inventory_stock gauge\n`;
  inventory.forEach(item => {
    prometheusText += `edge_inventory_stock{id="${item.id}",name="${item.name}"} ${item.stock}\n`;
  });

  res.set('Content-Type', 'text/plain');
  res.send(prometheusText);
});

// --- Background Store-and-Forward Worker ---
async function performSync(simulateFail = false) {
  const config = db.getConfig();
  if (!config.online) {
    return { success: false, reason: "Offline mode active" };
  }

  const queue = db.getQueue();
  const pendingItems = queue.filter(q => {
    if (q.status === 'pending') return true;
    if (q.status === 'failed') {
      // Exponential Backoff: delay retry by (2 ^ attempts) * 5 seconds. Max backoff cap is 5 minutes (300s).
      const backoffSec = Math.min(300, Math.pow(2, q.attempts) * 5);
      const allowedTime = new Date(new Date(q.created_at).getTime() + backoffSec * 1000);
      return new Date() >= allowedTime;
    }
    return false;
  });

  if (pendingItems.length === 0) {
    return { success: true, message: "No items to sync" };
  }

  metrics.syncAttempts++;
  const startTime = Date.now();
  console.log(`[Sync Worker] Attempting to sync ${pendingItems.length} transactions to cloud backend...`);

  try {
    // Send batch payload to cloud sync backend
    const url = simulateFail ? `${CLOUD_SYNC_URL}?simulate_fail=true` : CLOUD_SYNC_URL;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        warehouse_id: "EDGE-WAREHOUSE-01",
        region_config: {
          region_id: config.region_id || "DEFAULT",
          preferred_units: config.preferred_units || "units",
          drug_license_no: config.drug_license_no || "N/A"
        },
        batch: pendingItems
      }),
      signal: AbortSignal.timeout(5000) // 5s timeout
    });

    if (response.ok) {
      const responseData = await response.json();
      console.log("[Sync Worker] Synchronization successful. Server response:", responseData);
      
      const successIds = pendingItems.map(item => item.id);
      db.removeQueueItems(successIds);

      // Update local orders to synced status
      pendingItems.forEach(item => {
        if (item.action_type === 'CREATE_ORDER') {
          db.updateOrderStatus(item.payload.id, 'synced', new Date().toISOString());
        }
      });

      // Update sync configurations
      db.updateConfig('last_sync', new Date().toISOString());
      metrics.syncSuccesses++;
      metrics.lastSyncLatency = Date.now() - startTime;

      // Handle any inventory reconciliation sent from the cloud (e.g. cloud stock overrides)
      if (responseData.reconciliations && Array.isArray(responseData.reconciliations)) {
        responseData.reconciliations.forEach(recon => {
          console.log(`[Sync Worker] Reconciling stock for ${recon.id}: setting stock to ${recon.stock}`);
          db.setInventoryStock(recon.id, recon.stock);
        });
      }

      return { success: true, synced_count: pendingItems.length };
    } else {
      const errText = await response.text();
      throw new Error(`Cloud API returned status ${response.status}: ${errText}`);
    }
  } catch (err) {
    console.error("[Sync Worker] Sync failed:", err.message);
    
    // Update queue items with failed status, increment attempts, and record the failure reason
    pendingItems.forEach(item => {
      db.updateQueueItem(item.id, 'failed', item.attempts + 1, err.message);
      if (item.action_type === 'CREATE_ORDER') {
        db.updateOrderStatus(item.payload.id, 'failed');
      }
    });

    metrics.lastSyncLatency = Date.now() - startTime;
    return { success: false, error: err.message };
  }
}

// Set up periodic sync runner (every 10 seconds)
setInterval(async () => {
  try {
    await performSync();
  } catch (e) {
    console.error("[Sync Cron] Error running cron:", e.message);
  }
}, 10000);

app.listen(PORT, () => {
  console.log(`====================================================`);
  console.log(` PharmaEdgeFlow - Local Sync Service running on PORT ${PORT}`);
  console.log(` Database: ${isSqlite ? 'SQLite (native)' : 'JSON File Fallback'}`);
  console.log(` Cloud Target API: ${CLOUD_SYNC_URL}`);
  console.log(` Prometheus metrics: http://localhost:${PORT}/metrics`);
  console.log(`====================================================`);
});
