import express from 'express';
import cors from 'cors';
import http from 'http';

const app = express();
const PORT = process.env.PORT || 5003;
const LOCAL_SYNC_URL = process.env.LOCAL_SYNC_URL || 'http://localhost:5000';

app.use(cors());
app.use(express.json());

// In-memory Prometheus metrics
const metrics = {
  messagesReceived: 0,
  ordersCreated: 0,
  ordersFailed: 0,
  payloadBytes: 0
};

// Logger middleware
app.use((req, res, next) => {
  console.log(`[WhatsApp Service] [${new Date().toISOString()}] ${req.method} ${req.url}`);
  next();
});

// Parse inbound WhatsApp message
// Format expected: "ORDER [SKU] [QTY], [SKU] [QTY] FOR [CUSTOMER NAME]"
// E.g. "ORDER MED-001 10, MED-002 5 FOR Gramin Med Store"
app.post('/api/whatsapp/inbound', async (req, res) => {
  const { from, message } = req.body;
  
  if (!from || !message) {
    return res.status(400).json({ error: "Missing 'from' or 'message' field" });
  }

  metrics.messagesReceived++;
  metrics.payloadBytes += Buffer.byteLength(JSON.stringify(req.body));

  console.log(`[WhatsApp Inbound] Message from ${from}: "${message}"`);

  // Parse customer name: look for "FOR [name]" or "for [name]"
  const forMatch = message.match(/for\s+(.+)$/i);
  let customerName = forMatch ? forMatch[1].trim() : `WhatsApp Order (${from})`;

  // Remove the customer name part to make item parsing cleaner
  const itemsPart = forMatch ? message.substring(0, forMatch.index) : message;

  // Parse items: look for MED-XXX followed by quantity
  const itemRegex = /(MED-\d{3})[\s:-]+(\d+)/gi;
  const items = [];
  let match;

  while ((match = itemRegex.exec(itemsPart)) !== null) {
    const sku = match[1].toUpperCase();
    const qty = parseInt(match[2], 10);
    if (!isNaN(qty) && qty > 0) {
      items.push({ id: sku, qty });
    }
  }

  if (items.length === 0) {
    metrics.ordersFailed++;
    return res.json({
      success: false,
      reply: "❌ Invalid Order Format. Please use format: 'ORDER [SKU] [QTY] FOR [PHARMACY_NAME]'. Example: 'ORDER MED-001 10 FOR Gramin Pharmacy Muzaffarpur'."
    });
  }

  try {
    // 1. Fetch current inventory from local sync service to get drug names
    const invResponse = await fetch(`${LOCAL_SYNC_URL}/api/inventory`);
    let drugNames = {};
    if (invResponse.ok) {
      const inventory = await invResponse.json();
      inventory.forEach(item => {
        drugNames[item.id] = item.name;
      });
    }

    // 2. Submit order to local sync service
    const orderResponse = await fetch(`${LOCAL_SYNC_URL}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name: customerName,
        items: items
      })
    });

    const responseData = await orderResponse.json();

    if (orderResponse.ok) {
      metrics.ordersCreated++;
      
      // Format success message with drug names
      const itemDescriptions = items.map(item => {
        const name = drugNames[item.id] || item.id;
        return `${name} x ${item.qty}`;
      }).join(', ');

      const replyMessage = `✅ Order *${responseData.order.id}* placed successfully!\n` +
        `• Customer: ${customerName}\n` +
        `• Items: ${itemDescriptions}\n` +
        `• Status: Buffered locally (Offline-First)\n` +
        `• Sync State: PENDING`;

      return res.json({
        success: true,
        order_id: responseData.order.id,
        reply: replyMessage
      });
    } else {
      metrics.ordersFailed++;
      return res.json({
        success: false,
        reply: `❌ Order rejected by inventory system: ${responseData.error}`
      });
    }

  } catch (err) {
    metrics.ordersFailed++;
    console.error("[WhatsApp Gateway Error]", err.message);
    return res.json({
      success: false,
      reply: "⚠️ System offline/congested. Order could not be written to local database. Please retry in a few minutes."
    });
  }
});

// Prometheus Metrics Exporter
app.get('/metrics', (req, res) => {
  let prometheusText = `
# HELP whatsapp_messages_received_total Total inbound WhatsApp messages received
# TYPE whatsapp_messages_received_total counter
whatsapp_messages_received_total ${metrics.messagesReceived}

# HELP whatsapp_orders_created_total Total successful orders generated via WhatsApp
# TYPE whatsapp_orders_created_total counter
whatsapp_orders_created_total ${metrics.ordersCreated}

# HELP whatsapp_orders_failed_total Total failed or invalid WhatsApp order attempts
# TYPE whatsapp_orders_failed_total counter
whatsapp_orders_failed_total ${metrics.ordersFailed}

# HELP whatsapp_payload_bytes_total Total size of WhatsApp webhook requests processed in bytes
# TYPE whatsapp_payload_bytes_total counter
whatsapp_payload_bytes_total ${metrics.payloadBytes}
`;
  res.set('Content-Type', 'text/plain');
  res.send(prometheusText);
});

// Health check
app.get('/health', (req, res) => {
  res.json({ status: "healthy", uptime: process.uptime() });
});

app.listen(PORT, () => {
  console.log(`====================================================`);
  console.log(` PharmaEdgeFlow - WhatsApp Order service on PORT ${PORT}`);
  console.log(` Local Sync Service API: ${LOCAL_SYNC_URL}`);
  console.log(` Prometheus metrics: http://localhost:${PORT}/metrics`);
  console.log(`====================================================`);
});
