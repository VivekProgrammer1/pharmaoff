const API_BASE = (window.location.protocol === 'file:') ? 'http://localhost:5000/api' : `${window.location.origin}/api`;

// State
let inventory = [];
let cart = [];
let isOnline = true;

// DOM Elements
const inventoryBody = document.getElementById('inventory-body');
const selectMedicine = document.getElementById('select-medicine');
const orderQtyInput = document.getElementById('order-qty');
const addItemBtn = document.getElementById('add-item-btn');
const cartList = document.getElementById('cart-list');
const orderForm = document.getElementById('order-form');
const customerNameInput = document.getElementById('customer-name');
const networkBadge = document.getElementById('network-badge');
const toggleNetworkBtn = document.getElementById('toggle-network-btn');
const queueDepthEl = document.getElementById('queue-depth');
const lastSyncTimeEl = document.getElementById('last-sync-time');
const triggerSyncBtn = document.getElementById('trigger-sync-btn');
const ordersList = document.getElementById('orders-list');

// Init
document.addEventListener('DOMContentLoaded', () => {
  fetchData();
  // Poll state every 3 seconds to keep UI responsive to background sync updates
  setInterval(fetchSyncStatus, 3000);
  setInterval(fetchInventoryAndOrders, 5000);

  // Event Listeners
  addItemBtn.addEventListener('click', addToCart);
  orderForm.addEventListener('submit', placeOrder);
  toggleNetworkBtn.addEventListener('click', toggleNetwork);
  triggerSyncBtn.addEventListener('click', triggerSync);
  
  const logoutBtn = document.getElementById('logout-btn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', () => {
      sessionStorage.removeItem('vdi_session_token');
      sessionStorage.removeItem('vdi_username');
      window.location.href = 'vdi-login.html';
    });
  }

  // VDI Console Display
  const vdiUserDisplay = document.getElementById('vdi-user-display');
  if (vdiUserDisplay) {
    vdiUserDisplay.textContent = sessionStorage.getItem('vdi_username') || 'operator1';
  }

  // VDI session launcher click handler
  const launchVdiBtn = document.getElementById('launch-vdi-btn');
  if (launchVdiBtn) {
    launchVdiBtn.addEventListener('click', () => {
      const vdiUrl = `http://${window.location.hostname}:8080/vnc.html?autoconnect=true`;
      window.open(vdiUrl, '_blank');
    });
  }

  // WhatsApp simulation click handler
  const waSendBtn = document.getElementById('wa-send-btn');
  if (waSendBtn) {
    waSendBtn.addEventListener('click', sendMockWhatsAppMessage);
  }
});

// Fetch all initial data
async function fetchData() {
  await fetchInventoryAndOrders();
  await fetchSyncStatus();
}

async function fetchInventoryAndOrders() {
  try {
    const invRes = await fetch(`${API_BASE}/inventory`);
    inventory = await invRes.json();
    renderInventory();
    populateMedicineDropdown();

    const ordRes = await fetch(`${API_BASE}/orders`);
    const orders = await ordRes.json();
    renderOrders(orders);
  } catch (err) {
    console.error("Error fetching local data:", err);
  }
}

async function fetchSyncStatus() {
  try {
    const syncRes = await fetch(`${API_BASE}/sync/status`);
    const status = await syncRes.json();
    
    // Update network indicator
    isOnline = status.online;
    if (isOnline) {
      networkBadge.className = 'badge online';
      networkBadge.querySelector('.badge-text').textContent = 'ONLINE';
      toggleNetworkBtn.textContent = 'Simulate Network Drop';
      toggleNetworkBtn.className = 'action-btn-sm secondary-btn';
    } else {
      networkBadge.className = 'badge offline';
      networkBadge.querySelector('.badge-text').textContent = 'OFFLINE';
      toggleNetworkBtn.textContent = 'Restore Network Link';
      toggleNetworkBtn.className = 'action-btn-sm primary-btn';
    }

    // Update numbers
    queueDepthEl.textContent = status.pending_queue_count;
    
    if (status.last_sync && status.last_sync !== 'Never') {
      const date = new Date(status.last_sync);
      lastSyncTimeEl.textContent = date.toLocaleTimeString();
    } else {
      lastSyncTimeEl.textContent = 'Never';
    }
  } catch (err) {
    console.error("Error fetching sync status:", err);
  }
}

// Render local stock levels
function renderInventory() {
  inventoryBody.innerHTML = '';
  inventory.forEach(item => {
    let stockClass = 'stock-ok';
    if (item.stock === 0) {
      stockClass = 'stock-critical';
    } else if (item.stock < item.min_required) {
      stockClass = 'stock-warning';
    }

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><strong>${item.id}</strong></td>
      <td>${item.name}</td>
      <td><span class="${stockClass}">${item.stock} units</span></td>
      <td>${item.min_required} units</td>
      <td>
        <button class="action-btn-sm secondary-btn" onclick="adjustStock('${item.id}', 50)">+50 Restock</button>
      </td>
    `;
    inventoryBody.appendChild(tr);
  });
}

// Global scope helper for stock adjust
window.adjustStock = async function(id, amount) {
  try {
    const res = await fetch(`${API_BASE}/inventory/adjust`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, amount })
    });
    if (res.ok) {
      fetchData();
    } else {
      const err = await res.json();
      alert("Error adjusting stock: " + err.error);
    }
  } catch (err) {
    console.error(err);
  }
};

// Populate drug selectors
function populateMedicineDropdown() {
  const currentSelection = selectMedicine.value;
  selectMedicine.innerHTML = '';
  inventory.forEach(item => {
    const option = document.createElement('option');
    option.value = item.id;
    option.textContent = `${item.name} (Stock: ${item.stock})`;
    selectMedicine.appendChild(option);
  });
  if (currentSelection) selectMedicine.value = currentSelection;
}

// Cart management
function addToCart() {
  const medId = selectMedicine.value;
  const qty = parseInt(orderQtyInput.value);
  if (!medId || isNaN(qty) || qty <= 0) return;

  const medItem = inventory.find(i => i.id === medId);
  if (!medItem) return;

  if (medItem.stock < qty) {
    alert(`Insufficient local stock. Available: ${medItem.stock}`);
    return;
  }

  // Check if item already in cart
  const existing = cart.find(c => c.id === medId);
  if (existing) {
    if (medItem.stock < (existing.qty + qty)) {
      alert(`Cannot add more. Insufficient local stock.`);
      return;
    }
    existing.qty += qty;
  } else {
    cart.push({
      id: medId,
      name: medItem.name,
      qty: qty
    });
  }

  renderCart();
}

function removeFromCart(index) {
  cart.splice(index, 1);
  renderCart();
}
window.removeFromCart = removeFromCart; // Expose globally

function renderCart() {
  cartList.innerHTML = '';
  if (cart.length === 0) {
    cartList.innerHTML = '<li class="empty-cart">Cart is empty</li>';
    return;
  }

  cart.forEach((item, index) => {
    const li = document.createElement('li');
    li.className = 'cart-item';
    li.innerHTML = `
      <span>${item.name} x <strong>${item.qty}</strong></span>
      <button type="button" onclick="removeFromCart(${index})">✕</button>
    `;
    cartList.appendChild(li);
  });
}

// Order Submission
async function placeOrder(e) {
  e.preventDefault();
  if (cart.length === 0) {
    alert("Please add items to your cart first.");
    return;
  }

  const customer_name = customerNameInput.value.trim();
  const items = cart.map(c => ({ id: c.id, qty: c.qty }));

  try {
    const res = await fetch(`${API_BASE}/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customer_name, items })
    });

    if (res.ok) {
      cart = [];
      renderCart();
      customerNameInput.value = '';
      fetchData();
    } else {
      const err = await res.json();
      alert("Order failed: " + err.error);
    }
  } catch (err) {
    console.error("Order submission network error:", err);
    alert("Network error: Cannot talk to local sync service.");
  }
}

// Local Orders List render
function renderOrders(orders) {
  ordersList.innerHTML = '';
  if (orders.length === 0) {
    ordersList.innerHTML = '<p class="empty-cart">No orders recorded yet.</p>';
    return;
  }

  orders.forEach(order => {
    const orderCard = document.createElement('div');
    orderCard.className = 'order-card-item';
    
    const itemsSummary = order.items.map(it => {
      const inv = inventory.find(i => i.id === it.id);
      return `${inv ? inv.name : it.id} (${it.qty})`;
    }).join(', ');

    const date = new Date(order.created_at);

    orderCard.innerHTML = `
      <div class="order-card-header">
        <span class="order-id">${order.id}</span>
        <span class="order-badge ${order.status}">${order.status.toUpperCase()}</span>
      </div>
      <div class="order-items-summary">
        <strong>${order.customer_name}</strong>: ${itemsSummary}
      </div>
      <div class="order-footer">
        <span class="order-time">${date.toLocaleDateString()} ${date.toLocaleTimeString()}</span>
        ${order.synced_at ? `<span class="order-time" style="color:#10b981;">Synced: ${new Date(order.synced_at).toLocaleTimeString()}</span>` : ''}
      </div>
    `;
    ordersList.appendChild(orderCard);
  });
}

// Toggle connection
async function toggleNetwork() {
  const nextState = !isOnline;
  try {
    const res = await fetch(`${API_BASE}/sync/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ online: nextState })
    });
    if (res.ok) {
      fetchSyncStatus();
    }
  } catch (err) {
    console.error("Network toggle failed:", err);
  }
}

// Force Sync Action
async function triggerSync() {
  triggerSyncBtn.disabled = true;
  triggerSyncBtn.textContent = 'Syncing...';
  try {
    const res = await fetch(`${API_BASE}/sync/trigger`, {
      method: 'POST'
    });
    const result = await res.json();
    if (result.success) {
      if (result.synced_count > 0) {
        alert(`Successfully synchronized ${result.synced_count} items!`);
      } else {
        alert("Already in sync. No transactions to push.");
      }
    } else {
      alert("Synchronization failed: " + (result.error || result.reason));
    }
    fetchData();
  } catch (err) {
    console.error(err);
    alert("Connection error: Local sync service is not responding.");
  } finally {
    triggerSyncBtn.disabled = false;
    triggerSyncBtn.textContent = 'Force Sync Database';
  }
}

// Send Mock WhatsApp message
async function sendMockWhatsAppMessage() {
  const sender = document.getElementById('wa-sender').value.trim();
  const message = document.getElementById('wa-message').value.trim();
  const responseBox = document.getElementById('wa-chat-response');
  const replyText = document.getElementById('wa-reply-text');
  const waSendBtn = document.getElementById('wa-send-btn');

  if (!sender || !message) {
    alert("Please fill in both the phone number and message.");
    return;
  }

  waSendBtn.disabled = true;
  waSendBtn.textContent = 'Sending message...';
  responseBox.style.display = 'none';

  try {
    const waUrl = `http://${window.location.hostname}:5003/api/whatsapp/inbound`;
    const res = await fetch(waUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: sender, message: message })
    });

    if (res.ok) {
      const data = await res.json();
      responseBox.style.display = 'block';
      replyText.innerHTML = data.reply.replace(/\n/g, '<br>').replace(/\*(.*?)\*/g, '<strong>$1</strong>');
      // Proactively refresh local data so order displays instantly
      fetchInventoryAndOrders();
    } else {
      alert("WhatsApp Gateway returned an error.");
    }
  } catch (err) {
    console.error("WhatsApp Gateway connection failed:", err);
    alert("Could not connect to WhatsApp Integration Service. Verify it is running on port 5003.");
  } finally {
    waSendBtn.disabled = false;
    waSendBtn.textContent = 'Send Mock WhatsApp Message';
  }
}

