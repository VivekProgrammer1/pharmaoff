import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 5001;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// In-Memory Cloud Database
const database = {
  central_inventory: [
    { sku: "MED-001", name: "Paracetamol 500mg", stock_level: 5000, min_safety_stock: 1000 },
    { sku: "MED-002", name: "Amoxicillin 250mg", stock_level: 3000, min_safety_stock: 500 },
    { sku: "MED-003", name: "Metformin 500mg", stock_level: 10000, min_safety_stock: 2000 },
    { sku: "MED-004", name: "Atorvastatin 10mg", stock_level: 2000, min_safety_stock: 500 },
    { sku: "MED-005", name: "Ibuprofen 400mg", stock_level: 1500, min_safety_stock: 400 }
  ],
  warehouse_nodes: [
    { node_id: "EDGE-WAREHOUSE-01", name: "Warehouse Bihar - Tier 3", location: "Patna, BR", status: "active", last_ping: new Date().toISOString() },
    { node_id: "EDGE-WAREHOUSE-02", name: "Warehouse MP - Tier 2", location: "Dewas, MP", status: "offline", last_ping: new Date(Date.now() - 3600000).toISOString() },
    { node_id: "EDGE-WAREHOUSE-03", name: "Warehouse Assam - Tier 1", location: "Guwahati, AS", status: "active", last_ping: new Date().toISOString() },
    { node_id: "EDGE-WAREHOUSE-04", name: "Warehouse Rajasthan - Tier 2", location: "Jaipur, RJ", status: "active", last_ping: new Date().toISOString() },
    { node_id: "EDGE-WAREHOUSE-05", name: "Warehouse Punjab - Tier 1", location: "Ludhiana, PB", status: "active", last_ping: new Date().toISOString() },
    { node_id: "EDGE-WAREHOUSE-06", name: "Warehouse Kerala - Tier 3", location: "Kochi, KL", status: "active", last_ping: new Date().toISOString()},
    { node_id: "EDGE-WAREHOUSE-07", name: "Warehouse Tamil Nadu - Tier 2", location: "Chennai, TN", status: "active", last_ping: new Date().toISOString()},
    { node_id: "EDGE-WAREHOUSE-08", name: "Warehouse Karnataka - Tier 1", location: "Bengaluru, KA", status: "active", last_ping: new Date().toISOString()},
    { node_id: "EDGE-WAREHOUSE-09", name: "Warehouse Maharashtra - Tier 2", location: "Mumbai, MH", status: "active", last_ping: new Date().toISOString()},
    { node_id: "EDGE-WAREHOUSE-10", name: "Warehouse West Bengal - Tier 3", location: "Kolkata, WB", status: "active", last_ping: new Date().toISOString()}
    
  ],
  global_orders: [],
  sync_logs: [],
  dynamodb_failed_events: [], // Mock DynamoDB/Table Storage for failed sync/order events
  processed_event_keys: [], // Track processed warehouse event keys to prevent duplicates
  link_profiles: [
    { node_id: "EDGE-WAREHOUSE-01", region: "Bihar", type: "Satellite VSAT", capacity: "2 Mbps", latency: 640, costPerMb: 0.48, baseDataMb: 145.4, sla: "99.5% Uptime" },
    { node_id: "EDGE-WAREHOUSE-02", region: "Madhya Pradesh", type: "Broadband Fiber", capacity: "100 Mbps", latency: 14, costPerMb: 0.01, baseDataMb: 312.8, sla: "99.9% Uptime" },
    { node_id: "EDGE-WAREHOUSE-03", region: "Assam", type: "Cellular 4G/5G", capacity: "10 Mbps", latency: 95, costPerMb: 0.08, baseDataMb: 88.2, sla: "98.0% Uptime" },
    { node_id: "EDGE-WAREHOUSE-04", region: "Rajasthan", type: "Satellite VSAT", capacity: "2 Mbps", latency: 710, costPerMb: 0.48, baseDataMb: 110.5, sla: "99.2% Uptime" }
  ]
};

// Ingest Sync Batches from Edge Nodes
app.post('/api/cloud/sync', (req, res) => {
  const startTime = Date.now();
  const { warehouse_id, region_config, batch } = req.body;

  if (!warehouse_id || !Array.isArray(batch)) {
    return res.status(400).json({ error: "Missing warehouse_id or batch array" });
  }

  // Validate regional configuration rules (regulatory compliance checks)
  if (region_config && region_config.region_id && region_config.region_id.startsWith("BIHAR")) {
    if (!region_config.drug_license_no || !region_config.drug_license_no.startsWith("DL-BIH-")) {
      console.warn(`[Cloud DB Compliance Alert] Sync batch blocked for ${warehouse_id} due to invalid/missing Bihar drug license number.`);
      return res.status(400).json({ error: "Regulatory Clearance Failure: Invalid or missing drug license number for Bihar region" });
    }
    console.log(`[Cloud DB Compliance Check] Bihar regional clearance passed. License: ${region_config.drug_license_no}`);
  }

  console.log(`[Cloud DB] Processing sync request from node ${warehouse_id} with ${batch.length} items.`);

  // Update node status
  let node = database.warehouse_nodes.find(n => n.node_id === warehouse_id);
  if (!node) {
    node = { node_id: warehouse_id, name: `Warehouse ${warehouse_id}`, location: "Unknown", status: "active", last_ping: new Date().toISOString() };
    database.warehouse_nodes.push(node);
  } else {
    node.status = "active";
    node.last_ping = new Date().toISOString();
  }

  const reconciliations = [];
  let successfulSyncs = 0;

  try {
    if (req.query.simulate_fail === 'true') {
      throw new Error("Simulated cloud database connection failure");
    }

    for (const event of batch) {
      const { action_type, payload } = event;
      
      const eventKey = `${warehouse_id}:${event.id}`;
      if (database.processed_event_keys.includes(eventKey)) {
        console.log(`[Cloud DB] Event key ${eventKey} already processed. Skipping duplicate processing.`);
        successfulSyncs++;
        continue;
      }

      if (action_type === 'CREATE_ORDER') {
        const { id: order_id, customer_name, items, created_at } = payload;
        
        // Prevent duplicate sync (redundant but safe)
        const exists = database.global_orders.find(o => o.id === order_id);
        if (!exists) {
          database.global_orders.unshift({
            id: order_id,
            warehouse_id,
            customer_name,
            items,
            created_at,
            synced_at: new Date().toISOString()
          });

          // Deduct from central stock
          for (const item of items) {
            const dbItem = database.central_inventory.find(i => i.sku === item.id);
            if (dbItem) {
              dbItem.stock_level = Math.max(0, dbItem.stock_level - item.qty);
              
              // Business logic reconciliation: If central stock drops below safety margins, alert the node
              if (dbItem.stock_level < dbItem.min_safety_stock) {
                console.warn(`[Cloud DB Alert] Stock for ${dbItem.name} (${dbItem.sku}) has fallen below safety levels!`);
              }
            }
          }
        }
        database.processed_event_keys.push(eventKey);
        successfulSyncs++;
      } 
      
      else if (action_type === 'UPDATE_INVENTORY') {
        const { id: sku, amount } = payload;
        const dbItem = database.central_inventory.find(i => i.sku === sku);
        if (dbItem) {
          dbItem.stock_level += amount;
        }
        database.processed_event_keys.push(eventKey);
        successfulSyncs++;
      }
    }

    // Add a simulated network/DB processing latency for telemetry depth (30-110ms)
    const processingTime = (Date.now() - startTime) + Math.floor(Math.random() * 80 + 30);
    const sizeKb = batch.length * 1.5 + 2.0;

    // Logging the sync audit
    database.sync_logs.unshift({
      id: 'LOG-' + Math.random().toString(36).substr(2, 5).toUpperCase(),
      warehouse_id,
      batch_size: batch.length,
      success: true,
      processing_time_ms: processingTime,
      payload_size_kb: sizeKb,
      timestamp: new Date().toISOString()
    });

    res.json({
      message: `Batch successfully synced`,
      processed_count: successfulSyncs,
      reconciliations, // e.g. empty if no conflict overrides
      timestamp: new Date().toISOString()
    });

  } catch (err) {
    console.error(`[Cloud DB Error] Error processing sync batch:`, err.message);
    const processingTime = (Date.now() - startTime) + Math.floor(Math.random() * 30 + 10);
    const sizeKb = batch.length * 1.5 + 1.2;
    database.sync_logs.unshift({
      id: 'LOG-' + Math.random().toString(36).substr(2, 5).toUpperCase(),
      warehouse_id,
      batch_size: batch.length,
      success: false,
      processing_time_ms: processingTime,
      payload_size_kb: sizeKb,
      error: err.message,
      timestamp: new Date().toISOString()
    });

    // Log failed events to mock DynamoDB / Table Storage
    batch.forEach(event => {
      database.dynamodb_failed_events.unshift({
        event_id: event.id || 'EVT-' + Math.random().toString(36).substr(2, 9).toUpperCase(),
        warehouse_id,
        action_type: event.action_type,
        payload: event.payload,
        attempts: (event.attempts || 0) + 1,
        failure_reason: err.message,
        logged_at: new Date().toISOString()
      });
    });

    res.status(500).json({ error: "Failed to process batch", details: err.message });
  }
});


// Get Cloud Data for central dashboard visualization
app.get('/api/cloud/data', (req, res) => {
  res.json(database);
});

// Get failed events from DynamoDB mock
app.get('/api/cloud/dynamodb/failed-events', (req, res) => {
  res.json(database.dynamodb_failed_events);
});

// Network Monitoring API: Aggregates sync logs data sizes for each node
app.get('/api/cloud/bandwidth-metrics', (req, res) => {
  try {
    const calculatedProfiles = database.link_profiles.map(profile => {
      // Find all sync logs for this warehouse
      const logs = database.sync_logs.filter(
        log => log.warehouse_id === profile.node_id
      );

      // Sum raw transaction payload sizes (in KB) and convert to MB
      const syncDataKb = logs.reduce((sum, log) => sum + (log.payload_size_kb || 0), 0);
      const syncDataMb = syncDataKb / 1024;

      // Add base historical traffic baseline
      const totalDataMb = profile.baseDataMb + syncDataMb;

      // Compute current cost dynamically: Data consumed * Cost per Megabyte
      const currentCost = totalDataMb * profile.costPerMb;

      return {
        node_id: profile.node_id,
        region: profile.region,
        type: profile.type,
        capacity: profile.capacity,
        latency: profile.latency,
        costPerMb: profile.costPerMb,
        totalDataMb: parseFloat(totalDataMb.toFixed(3)),
        currentCost: parseFloat(currentCost.toFixed(2)),
        sla: profile.sla
      };
    });

    res.json(calculatedProfiles);
  } catch (err) {
    res.status(500).json({ error: "Failed to aggregate bandwidth data", details: err.message });
  }
});

// Billing Rate Registry API
app.get('/api/cloud/billing-rates', (req, res) => {
  res.json({
    "Satellite VSAT": { costPerMb: 0.48, billingUnit: "USD/MB" },
    "Cellular 4G/5G": { costPerMb: 0.08, billingUnit: "USD/MB" },
    "Broadband Fiber": { costPerMb: 0.01, billingUnit: "USD/MB" }
  });
});

// Trigger a central administrative stock restock (for testing/demo replenishment)
app.post('/api/cloud/replenish', (req, res) => {
  const { sku, amount } = req.body;
  if (!sku || typeof amount !== 'number') {
    return res.status(400).json({ error: "Missing sku or amount (number)" });
  }

  const dbItem = database.central_inventory.find(i => i.sku === sku);
  if (dbItem) {
    dbItem.stock_level += amount;
    return res.json({ message: `Replenished ${sku} by ${amount}`, item: dbItem });
  }
  res.status(404).json({ error: "SKU not found" });
});

// Prometheus Exporter Endpoint for Serverless / Cloud Sync Telemetry
app.get('/metrics', (req, res) => {
  const logs = database.sync_logs;
  const totalSyncs = logs.length;
  const failedSyncs = logs.filter(l => !l.success).length;
  const successfulSyncs = totalSyncs - failedSyncs;
  const totalOrders = database.global_orders.length;

  // Active nodes (pinged within the last 60 seconds)
  const activeNodes = database.warehouse_nodes.filter(n => {
    const elapsed = Date.now() - new Date(n.last_ping).getTime();
    return n.status === 'active' && elapsed < 60000;
  }).length;

  // Items below safety threshold
  const safetyAlerts = database.central_inventory.filter(
    item => item.stock_level < item.min_safety_stock
  ).length;

  // Average latency calculation
  let avgLatencyMs = 0;
  if (totalSyncs > 0) {
    const totalLatency = logs.reduce((sum, log) => sum + (log.processing_time_ms || 0), 0);
    avgLatencyMs = totalLatency / totalSyncs;
  }

  let prometheusText = `
# HELP cloud_sync_requests_total Total serverless batch sync invocations received
# TYPE cloud_sync_requests_total counter
cloud_sync_requests_total ${totalSyncs}

# HELP cloud_sync_failures_total Total failed serverless sync invocations
# TYPE cloud_sync_failures_total counter
cloud_sync_failures_total ${failedSyncs}

# HELP cloud_sync_success_total Total successful serverless sync transactions completed
# TYPE cloud_sync_success_total counter
cloud_sync_success_total ${successfulSyncs}

# HELP cloud_orders_ingested_total Total consolidated customer orders ingested
# TYPE cloud_orders_ingested_total counter
cloud_orders_ingested_total ${totalOrders}

# HELP cloud_warehouse_nodes_active Count of active edge nodes currently sending heartbeats
# TYPE cloud_warehouse_nodes_active gauge
cloud_warehouse_nodes_active ${activeNodes}

# HELP cloud_inventory_safety_alerts Number of central stock items currently below safety margins
# TYPE cloud_inventory_safety_alerts gauge
cloud_inventory_safety_alerts ${safetyAlerts}

# HELP cloud_sync_latency_seconds Average execution duration of cloud sync transactions in seconds
# TYPE cloud_sync_latency_seconds gauge
cloud_sync_latency_seconds ${avgLatencyMs / 1000}
`;

  // Append individual central inventory stock levels
  prometheusText += `\n# HELP cloud_central_inventory_stock Current central warehouse stock levels\n# TYPE cloud_central_inventory_stock gauge\n`;
  database.central_inventory.forEach(item => {
    prometheusText += `cloud_central_inventory_stock{sku="${item.sku}",name="${item.name}"} ${item.stock_level}\n`;
  });

  res.set('Content-Type', 'text/plain');
  res.send(prometheusText);
});

// Fallback to serve the dashboard UI
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`====================================================`);
  console.log(` Cloud Backend Mock running at http://localhost:${PORT}`);
  console.log(` Ingestion Sync endpoint: http://localhost:${PORT}/api/cloud/sync`);
  console.log(`====================================================`);
});
