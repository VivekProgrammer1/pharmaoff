import fs from 'fs';
import path from 'path';

let db;
let isSqlite = false;

// Fallback JSON database implementation in case node:sqlite has issues on the host
class JsonDatabase {
  constructor(filePath) {
    this.filePath = filePath;
    this.data = {
      inventory: [
        { id: "MED-001", name: "Paracetamol 500mg", stock: 120, min_required: 50, last_updated: new Date().toISOString() },
        { id: "MED-002", name: "Amoxicillin 250mg", stock: 80, min_required: 30, last_updated: new Date().toISOString() },
        { id: "MED-003", name: "Metformin 500mg", stock: 250, min_required: 100, last_updated: new Date().toISOString() },
        { id: "MED-004", name: "Atorvastatin 10mg", stock: 45, min_required: 40, last_updated: new Date().toISOString() },
        { id: "MED-005", name: "Ibuprofen 400mg", stock: 15, min_required: 50, last_updated: new Date().toISOString() }
      ],
      orders: [],
      sync_queue: [],
      config: { 
        online: true, 
        last_sync: null,
        region_id: "BIHAR-T3",
        preferred_units: "vials",
        drug_license_no: "DL-BIH-992348"
      }
    };
    this.load();

    // Ensure all config defaults are present after loading
    const defaults = { 
      online: true, 
      last_sync: null, 
      region_id: "BIHAR-T3", 
      preferred_units: "vials", 
      drug_license_no: "DL-BIH-992348" 
    };
    this.data.config = { ...defaults, ...this.data.config };
    this.save();
  }

  load() {
    if (fs.existsSync(this.filePath)) {
      try {
        const fileContent = fs.readFileSync(this.filePath, 'utf8');
        this.data = JSON.parse(fileContent);
      } catch (err) {
        console.error("Error loading JSON database, using defaults:", err);
      }
    } else {
      this.save();
    }
  }

  save() {
    try {
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf8');
    } catch (err) {
      console.error("Error writing to JSON database:", err);
    }
  }

  getInventory() {
    return this.data.inventory;
  }

  adjustInventory(id, amount) {
    const item = this.data.inventory.find(i => i.id === id);
    if (item) {
      item.stock += amount;
      item.last_updated = new Date().toISOString();
      this.save();
      return item;
    }
    return null;
  }

  setInventoryStock(id, stock) {
    const item = this.data.inventory.find(i => i.id === id);
    if (item) {
      item.stock = stock;
      item.last_updated = new Date().toISOString();
      this.save();
      return item;
    }
    return null;
  }

  getOrders() {
    return this.data.orders;
  }

  createOrder(order) {
    this.data.orders.push(order);
    this.save();
  }

  updateOrderStatus(orderId, status, syncedAt = null) {
    const order = this.data.orders.find(o => o.id === orderId);
    if (order) {
      order.status = status;
      if (syncedAt) order.synced_at = syncedAt;
      this.save();
    }
  }

  getQueue() {
    return this.data.sync_queue;
  }

  addToQueue(actionType, payload) {
    const queueItem = {
      id: Date.now() + Math.random().toString(36).substr(2, 5),
      action_type: actionType,
      payload,
      status: "pending",
      attempts: 0,
      failure_reason: null,
      created_at: new Date().toISOString()
    };
    this.data.sync_queue.push(queueItem);
    this.save();
    return queueItem;
  }

  updateQueueItem(id, status, attempts, failureReason = null) {
    const item = this.data.sync_queue.find(q => q.id === id);
    if (item) {
      item.status = status;
      item.attempts = attempts;
      item.failure_reason = failureReason;
      item.created_at = new Date().toISOString();
      this.save();
    }
  }

  removeQueueItems(ids) {
    this.data.sync_queue = this.data.sync_queue.filter(q => !ids.includes(q.id));
    this.save();
  }

  getConfig() {
    return this.data.config;
  }

  updateConfig(key, value) {
    this.data.config[key] = value;
    this.save();
  }
}

// Try loading native sqlite if available
try {
  const { DatabaseSync } = await import('node:sqlite');
  const dbPath = path.resolve('local_warehouse.db');
  const sqliteDb = new DatabaseSync(dbPath);
  
  // Set up schema
  sqliteDb.exec(`
    CREATE TABLE IF NOT EXISTS inventory (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      stock INTEGER NOT NULL,
      min_required INTEGER NOT NULL,
      last_updated TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      customer_name TEXT NOT NULL,
      items TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      synced_at TEXT
    );
    CREATE TABLE IF NOT EXISTS sync_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action_type TEXT NOT NULL,
      payload TEXT NOT NULL,
      status TEXT NOT NULL,
      attempts INTEGER DEFAULT 0,
      failure_reason TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS app_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  // Migration: Ensure failure_reason column exists for existing setups
  try {
    sqliteDb.exec("ALTER TABLE sync_queue ADD COLUMN failure_reason TEXT;");
  } catch (e) {
    // Ignore error if column already exists
  }

  // Seed inventory if empty
  const countStmt = sqliteDb.prepare("SELECT COUNT(*) as count FROM inventory");
  const result = countStmt.get();
  if (result.count === 0) {
    const seedStmt = sqliteDb.prepare("INSERT INTO inventory (id, name, stock, min_required, last_updated) VALUES (?, ?, ?, ?, ?)");
    seedStmt.run("MED-001", "Paracetamol 500mg", 120, 50, new Date().toISOString());
    seedStmt.run("MED-002", "Amoxicillin 250mg", 80, 30, new Date().toISOString());
    seedStmt.run("MED-003", "Metformin 500mg", 250, 100, new Date().toISOString());
    seedStmt.run("MED-004", "Atorvastatin 10mg", 45, 40, new Date().toISOString());
    seedStmt.run("MED-005", "Ibuprofen 400mg", 15, 50, new Date().toISOString());
  }

  // Seed app config if empty
  const configCount = sqliteDb.prepare("SELECT COUNT(*) as count FROM app_config").get();
  if (configCount.count === 0) {
    sqliteDb.prepare("INSERT INTO app_config (key, value) VALUES (?, ?)").run("online", "true");
    sqliteDb.prepare("INSERT INTO app_config (key, value) VALUES (?, ?)").run("last_sync", "");
  }

  // Ensure default regional config keys are seeded
  try {
    const insertStmt = sqliteDb.prepare("INSERT OR IGNORE INTO app_config (key, value) VALUES (?, ?)");
    insertStmt.run("region_id", "BIHAR-T3");
    insertStmt.run("preferred_units", "vials");
    insertStmt.run("drug_license_no", "DL-BIH-992348");
  } catch (e) {
    // Ignore seeding errors
  }

  console.log("Using native node:sqlite database at:", dbPath);
  isSqlite = true;

  db = {
    getInventory: () => {
      const stmt = sqliteDb.prepare("SELECT * FROM inventory");
      return stmt.all();
    },
    adjustInventory: (id, amount) => {
      const getStmt = sqliteDb.prepare("SELECT * FROM inventory WHERE id = ?");
      const item = getStmt.get(id);
      if (item) {
        const newStock = item.stock + amount;
        const now = new Date().toISOString();
        sqliteDb.prepare("UPDATE inventory SET stock = ?, last_updated = ? WHERE id = ?").run(newStock, now, id);
        return { ...item, stock: newStock, last_updated: now };
      }
      return null;
    },
    setInventoryStock: (id, stock) => {
      const getStmt = sqliteDb.prepare("SELECT * FROM inventory WHERE id = ?");
      const item = getStmt.get(id);
      if (item) {
        const now = new Date().toISOString();
        sqliteDb.prepare("UPDATE inventory SET stock = ?, last_updated = ? WHERE id = ?").run(stock, now, id);
        return { ...item, stock, last_updated: now };
      }
      return null;
    },
    getOrders: () => {
      const stmt = sqliteDb.prepare("SELECT * FROM orders ORDER BY created_at DESC");
      return stmt.all().map(o => ({ ...o, items: JSON.parse(o.items) }));
    },
    createOrder: (order) => {
      const stmt = sqliteDb.prepare("INSERT INTO orders (id, customer_name, items, status, created_at) VALUES (?, ?, ?, ?, ?)");
      stmt.run(order.id, order.customer_name, JSON.stringify(order.items), order.status, order.created_at);
    },
    updateOrderStatus: (orderId, status, syncedAt = null) => {
      const stmt = sqliteDb.prepare("UPDATE orders SET status = ?, synced_at = ? WHERE id = ?");
      stmt.run(status, syncedAt, orderId);
    },
    getQueue: () => {
      const stmt = sqliteDb.prepare("SELECT * FROM sync_queue ORDER BY id ASC");
      return stmt.all().map(q => ({ ...q, payload: JSON.parse(q.payload) }));
    },
    addToQueue: (actionType, payload) => {
      const now = new Date().toISOString();
      const stmt = sqliteDb.prepare("INSERT INTO sync_queue (action_type, payload, status, attempts, created_at) VALUES (?, ?, 'pending', 0, ?)");
      const res = stmt.run(actionType, JSON.stringify(payload), now);
      return {
        id: res.lastInsertRowid,
        action_type: actionType,
        payload,
        status: "pending",
        attempts: 0,
        failure_reason: null,
        created_at: now
      };
    },
    updateQueueItem: (id, status, attempts, failureReason = null) => {
      const now = new Date().toISOString();
      const stmt = sqliteDb.prepare("UPDATE sync_queue SET status = ?, attempts = ?, failure_reason = ?, created_at = ? WHERE id = ?");
      stmt.run(status, attempts, failureReason, now, id);
    },
    removeQueueItems: (ids) => {
      if (ids.length === 0) return;
      const placeholders = ids.map(() => "?").join(",");
      const stmt = sqliteDb.prepare(`DELETE FROM sync_queue WHERE id IN (${placeholders})`);
      stmt.run(...ids);
    },
    getConfig: () => {
      const stmt = sqliteDb.prepare("SELECT * FROM app_config");
      const rows = stmt.all();
      const config = {};
      rows.forEach(r => {
        config[r.key] = r.key === 'online' ? r.value === 'true' : r.value;
      });
      return config;
    },
    updateConfig: (key, value) => {
      const stmt = sqliteDb.prepare("INSERT OR REPLACE INTO app_config (key, value) VALUES (?, ?)");
      stmt.run(key, String(value));
    }
  };

} catch (err) {
  console.warn("Unable to load node:sqlite (might be disabled or not fully supported). Falling back to JSON file database...", err.message);
  db = new JsonDatabase(path.resolve('local_warehouse.json'));
}

export { db, isSqlite };
