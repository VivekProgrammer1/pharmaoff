# 🎮 PharmaEdgeFlow Network & Sync Simulator

This simulator allows you to run the entire distributed architecture locally on your machine and interactively test how the edge warehouse buffers transactions offline and reconciles them when connectivity is restored.

## 🚀 How to Run the Simulator

1. **Install Node dependencies**:
   Open a terminal and run npm installs:
   ```bash
   cd C:\pharmaoff\edge-node\local-sync-service
   npm install
   
   cd C:\pharmaoff\cloud-backend
   npm install
   ```

2. **Launch the Interactive Python Simulator**:
   Ensure you have Python 3 installed. Run the following command:
   ```bash
   cd C:\pharmaoff\simulator
   python run_simulation.py
   ```

## 🎮 Inside the Simulator

Once launched, the terminal dashboard will provide the following options:

- **[1] Toggle Network Connection**: Instantly switch the link between the regional warehouse and the cloud between **ONLINE** and **OFFLINE**.
- **[2] Generate Mock Order**: Inject a random medicine order into the local warehouse queue. If the link is offline, watch the order buffer locally and the local stock decrease.
- **[3] Force Cloud Sync**: Request the local node to run its sync loop immediately.
- **[4] Open Dashboard browser views**: Automatically open both the **Local Warehouse Terminal** and **Central Cloud Control Tower** in your default web browser.
- **[5] Exit & Stop Servers**: Cleanly close both background server processes.

---

## 🔬 Scenario to Test (Resilience Demo)

1. Open both dashboards by pressing `4` in the simulator (or navigate to `http://localhost:5000` and `http://localhost:5001`).
2. Press `1` in the simulator (or use the button in the UI) to set the edge warehouse to **OFFLINE**.
3. Generate several orders using option `2`.
4. Observe:
   - The orders appear in the **Local Orders** feed marked as `PENDING`.
   - The **Pending Sync Queue** counter rises.
   - The **Central Cloud Control Tower** does *not* receive these orders, preserving consistent local operations.
5. Press `1` to toggle connection back to **ONLINE**.
6. Wait 10 seconds (or press `3` to force sync).
7. Observe:
   - The sync queue depth drops to `0`.
   - The local orders update to `SYNCED`.
   - The central cloud dashboard displays the orders, adjusts global stock, and logs audit events.
