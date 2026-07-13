# PharmaEdgeFlow 💊🌐

### Resilient Cloud-Native Operations for Regional Pharmacy Distribution
PharmaEdgeFlow is an enterprise-grade cloud-native orchestration platform designed to enable regional pharmacy warehouses in remote or Tier 2/3/4 areas to manage medicine orders and inventory with high resilience, even under erratic network conditions.

---

## 🏛️ Project Architecture

```
                               +--------------------------------------------+
                               |           Central Cloud Platform           |
                               |                                            |
                               |  +------------------+  Replication  +---+  |
                               |  | Primary Region A | ------------> | B |  |
                               |  | (API Gwy + Lmbda)|               +---+  |
                               |  +--------+---------+                      |
                               |           | RDS PostgreSQL DB              |
                               +-----------+--------------------------------+
                                           ^
                                           | Sync API (HTTPS via DNS Failover)
                                           v
                               +-----------+--------------------------------+
                               |        Regional Warehouse Edge Node        |
                               |       (Orchestrated via K3s Cluster)       |
                               |                                            |
                               |   +-------------------+                    |
                               |   |  Lightweight VDI  | (Web noVNC Access)  |
                               |   | (Chromium Kiosk)  | [Limit: 500m CPU]  |
                               |   +---------+---------+                    |
                               |             | Local LAN                    |
                               |             v                              |
                               |   +---------+---------+   Inbound SMS      |
                               |   |     Local UI      | <------------+     |
                               |   |  (Nginx Port 80)  |              |     |
                               |   +---------+---------+              |     |
                               |             | API Path               |     |
                               |             v                        |     |
                               |   +---------+---------+              |     |
                               |   | Sync & Queue Mgr  |              |     |
                               |   |  (Node Port 5000) |              |     |
                               |   +---------+---------+              |     |
                               |             |                        |     |
                               |             v                        v     |
                               |   +---------+---------+      +-------+-----+  |
                               |   |   SQLite DB       | <--- | WhatsApp Svc|  |
                               |   | (Offline Buffer)  |      | (Port 5003) |  |
                               |   +-------------------+      +-------------+  |
                               +--------------------------------------------+
```

### Key Technical Features
1. **Offline-First Transaction Buffer**: Local warehouse operations (orders, receipts) are recorded in a local SQLite database and queued for synchronization.
2. **Store-and-Forward Sync Protocol**: Background synchronization worker detects network status. When online, it pushes pending local queue items to the central API and resolves inventory conflicts with exponential backoff.
3. **Secure VDI Operator Desktop**: A custom lightweight Alpine VDI container running Xvfb, Openbox, x11vnc, noVNC, and Chromium in kiosk mode, restricted to strict resource usage rules (500m CPU, 512MB RAM) to prevent edge resource exhaustion.
4. **WhatsApp Order Gateway Integration**: Parses text-based incoming orders (`ORDER [SKU] [QTY] FOR [PHARMACY]`) via a regex matching handler, creates orders locally, and reports metrics via a Prometheus `/metrics` exporter.
5. **Multi-Region Disaster Recovery IaC**: Infrastructure provisioned using Terraform across primary (`us-east-1`) and secondary (`us-west-2`) regions, including RDS cross-region replication, failover API gateways, and secondary sync lambdas.
6. **Prometheus & Grafana Observability**: Edge-to-cloud metrics tracking network drop status, queue depths, synchronization latencies, and WhatsApp order counts.

---

## 📁 Repository Structure

- 🚀 [cloud-backend/](file:///C:/pharmaoff/cloud-backend) — Serverless cloud sync lambdas and DB schema.
- 📦 [edge-node/](file:///C:/pharmaoff/edge-node) — Local sync microservice, lightweight UI, WhatsApp gateway, Dockerfiles, and K3s manifests.
- 🛠️ [infrastructure/](file:///C:/pharmaoff/infrastructure) — Terraform IaC configurations and Ansible automation playbooks.
- 📊 [monitoring/](file:///C:/pharmaoff/monitoring) — Prometheus & Grafana configurations and metrics dashboards.
- 🎮 [simulator/](file:///C:/pharmaoff/simulator) — Verification tests, network drops, and sync simulator scripts.

---

## 🚦 Getting Started (Local Quickstart)

To run the complete system simulation locally, follow the steps below:

### 1. Prerequisite Setup
Make sure you have Node.js (v18+) and Python 3.x installed.

Run the dependency installer commands:
```bash
# Install local sync dependencies
cd C:\pharmaoff\edge-node\local-sync-service
npm install

# Install WhatsApp service dependencies
cd C:\pharmaoff\edge-node\whatsapp-service
npm install

# Install cloud backend dependencies
cd C:\pharmaoff\cloud-backend
npm install
```
*(On Windows, if Powershell scripts are disabled, run using `npm.cmd install`)*

### 2. Start the Orchestrator
Launch all services (Cloud Ingest, Local Sync, WhatsApp Gateway, Notifications, and DNS Failover Daemon) simultaneously:
```bash
cd C:\pharmaoff
python start_all.py
```

### 3. Access Dashboards
Open your browser to:
- **Local Warehouse Terminal**: `http://localhost:5000`
  - VDI Operator login credentials: Username: `operator1` | Password: `securepass123`
- **Central Cloud Control Tower**: `http://localhost:5001`
- **WhatsApp Order Simulator Panel**: Integrated directly into the Local Warehouse UI page for interactive testing.

---

## 🔬 Automated Testing & Verification

We have provided automated test suites to verify resilience and messaging functionality under simulated network drops:

### 1. Run Core Sync Resilience Verification
Tests offline buffering, connection dropping, order caching, reconnection, and database replication:
```bash
cd C:\pharmaoff
python simulator/test_sync_flow.py
```

### 2. Run WhatsApp Order Pipeline Verification
Tests WhatsApp text message receipt, regex parsing, local SQLite order injection, sync queue updating, replication to RDS central DB, and Prometheus metrics updates:
```bash
cd C:\pharmaoff
python simulator/test_whatsapp_flow.py
```
