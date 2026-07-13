const API_BASE = 'http://localhost:5001/api/cloud';

// State
let centralInventory = [];
let warehouseNodes = [];
let globalOrders = [];
let syncLogs = [];

// DOM Elements
const totalNodesEl = document.getElementById('total-nodes');
const totalOrdersEl = document.getElementById('total-orders');
const activePingsEl = document.getElementById('active-pings');
const lastIngestLogEl = document.getElementById('last-ingest-log');

const inventoryBody = document.getElementById('inventory-body');
const nodesBody = document.getElementById('nodes-body');
const ordersTimeline = document.getElementById('orders-timeline');
const syncLogsList = document.getElementById('sync-logs');

// Modal Elements
const modal = document.getElementById('replenish-modal');
const openModalBtn = document.getElementById('demo-replenish-btn');
const closeModalBtn = document.getElementById('close-modal');
const replenishForm = document.getElementById('replenish-form');
const modalSkuSelect = document.getElementById('modal-sku');
const modalQtyInput = document.getElementById('modal-qty');

document.addEventListener('DOMContentLoaded', () => {
  fetchCloudData();
  // Poll cloud database state every 3 seconds
  setInterval(fetchCloudData, 3000);

  // Modal setup
  openModalBtn.addEventListener('click', () => {
    populateModalDropdown();
    modal.style.display = 'block';
  });
  closeModalBtn.addEventListener('click', () => modal.style.display = 'none');
  window.addEventListener('click', (e) => {
    if (e.target === modal) modal.style.display = 'none';
  });

  replenishForm.addEventListener('submit', handleReplenishSubmit);
});

// Main data fetcher
async function fetchCloudData() {
  try {
    const res = await fetch(`${API_BASE}/data`);
    if (!res.ok) throw new Error("Failed to contact cloud API");
    const data = await res.json();
    
    centralInventory = data.central_inventory;
    warehouseNodes = data.warehouse_nodes;
    globalOrders = data.global_orders;
    syncLogs = data.sync_logs;

    renderWidgets();
    renderInventory();
    renderNodes();
    renderOrders();
    renderLogs();
  } catch (err) {
    console.error("Cloud Dashboard Poll Error:", err);
  }
}

// Widget rendering
function renderWidgets() {
  totalNodesEl.textContent = warehouseNodes.length;
  totalOrdersEl.textContent = globalOrders.length;

  // Active nodes (pinged in the last 60 seconds)
  const activeCount = warehouseNodes.filter(node => {
    const elapsed = Date.now() - new Date(node.last_ping).getTime();
    return node.status === 'active' && elapsed < 60000;
  }).length;
  activePingsEl.textContent = activeCount;

  // Last sync log time
  if (syncLogs.length > 0) {
    const latest = new Date(syncLogs[0].timestamp);
    lastIngestLogEl.textContent = latest.toLocaleTimeString();
  } else {
    lastIngestLogEl.textContent = 'None';
  }
}

// Inventory rendering
function renderInventory() {
  inventoryBody.innerHTML = '';
  centralInventory.forEach(item => {
    let alertClass = 'status-ok';
    let statusText = 'SAFE';

    if (item.stock_level === 0) {
      alertClass = 'status-critical';
      statusText = 'OUT OF STOCK';
    } else if (item.stock_level < item.min_safety_stock) {
      alertClass = 'status-warning';
      statusText = 'LOW SAFETY';
    }

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><strong>${item.sku}</strong></td>
      <td>${item.name}</td>
      <td>${item.stock_level.toLocaleString()} units</td>
      <td>${item.min_safety_stock.toLocaleString()} units</td>
      <td><span class="${alertClass}">${statusText}</span></td>
    `;
    inventoryBody.appendChild(tr);
  });
}

// Node status rendering
function renderNodes() {
  nodesBody.innerHTML = '';
  warehouseNodes.forEach(node => {
    const elapsed = Date.now() - new Date(node.last_ping).getTime();
    // Mark as offline if no ping for over 15 seconds (very sensitive for edge demo!)
    const isNodeOnline = node.status === 'active' && elapsed < 15000;

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><strong>${node.node_id}</strong></td>
      <td>${node.name}</td>
      <td>${node.location}</td>
      <td>
        <span class="badge ${isNodeOnline ? 'node-active' : 'node-offline'}">
          <span class="badge-dot"></span>
          <span class="badge-text">${isNodeOnline ? 'CONNECTED' : 'DISCONNECTED'}</span>
        </span>
      </td>
      <td>${new Date(node.last_ping).toLocaleTimeString()}</td>
    `;
    nodesBody.appendChild(tr);
  });
}

// Global orders rendering
function renderOrders() {
  ordersTimeline.innerHTML = '';
  if (globalOrders.length === 0) {
    ordersTimeline.innerHTML = '<p class="loading">No global orders synced yet.</p>';
    return;
  }

  globalOrders.forEach(order => {
    const card = document.createElement('div');
    card.className = 'order-card';

    const itemsSummary = order.items.map(it => {
      const match = centralInventory.find(i => i.sku === it.id);
      return `${match ? match.name : it.id} (Qty: ${it.qty})`;
    }).join(', ');

    const date = new Date(order.created_at);

    card.innerHTML = `
      <div class="order-meta">
        <span class="order-id">🆔 ${order.id}</span>
        <span class="order-node">📍 ${order.warehouse_id}</span>
      </div>
      <div class="order-cust">${order.customer_name}</div>
      <div class="order-items">Items: ${itemsSummary}</div>
      <div style="font-size: 0.75rem; color:#94a3b8; margin-top: 8px; text-align: right;">
        Synced: ${new Date(order.synced_at).toLocaleTimeString()} | Created: ${date.toLocaleTimeString()}
      </div>
    `;
    ordersTimeline.appendChild(card);
  });
}

// Logs rendering
function renderLogs() {
  syncLogsList.innerHTML = '';
  if (syncLogs.length === 0) {
    syncLogsList.innerHTML = '<li class="loading">No audits logs recorded.</li>';
    return;
  }

  syncLogs.slice(0, 10).forEach(log => {
    const li = document.createElement('li');
    li.className = log.success ? 'log-item' : 'log-item fail';
    
    const time = new Date(log.timestamp).toLocaleTimeString();
    
    if (log.success) {
      li.innerHTML = `
        <span>✅ Ingest success from [${log.warehouse_id}] - Batch: ${log.batch_size} ops</span>
        <span class="log-time">${time}</span>
      `;
    } else {
      li.innerHTML = `
        <span>❌ Ingest FAILED from [${log.warehouse_id}] - Error: ${log.error}</span>
        <span class="log-time">${time}</span>
      `;
    }
    syncLogsList.appendChild(li);
  });
}

// Populate Replenish Selector
function populateModalDropdown() {
  modalSkuSelect.innerHTML = '';
  centralInventory.forEach(item => {
    const opt = document.createElement('option');
    opt.value = item.sku;
    opt.textContent = `${item.sku} - ${item.name} (Stock: ${item.stock_level})`;
    modalSkuSelect.appendChild(opt);
  });
}

// Handle Form submit
async function handleReplenishSubmit(e) {
  e.preventDefault();
  const sku = modalSkuSelect.value;
  const amount = parseInt(modalQtyInput.value);

  if (!sku || isNaN(amount)) return;

  try {
    const res = await fetch(`${API_BASE}/replenish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sku, amount })
    });
    if (res.ok) {
      modal.style.display = 'none';
      fetchCloudData();
    } else {
      const err = await res.json();
      alert("Failed replenishment: " + err.error);
    }
  } catch (err) {
    console.error(err);
    alert("Network error running replenishment");
  }
}
