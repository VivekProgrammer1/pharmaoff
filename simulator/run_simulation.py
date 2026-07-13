import os
import sys
import time
import subprocess
import signal
import webbrowser
import json
import random
import http.client
import urllib.parse

# Configurations
LOCAL_API_HOST = "localhost"
LOCAL_API_PORT = 5000
CLOUD_API_PORT = 5001

edge_process = None
cloud_process = None

def get_base_dir():
    return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def start_servers():
    global edge_process, cloud_process
    base_dir = get_base_dir()
    
    edge_dir = os.path.join(base_dir, "edge-node", "local-sync-service")
    cloud_dir = os.path.join(base_dir, "cloud-backend")
    
    print("\n[Simulator] Bootstrapping Node.js servers in background...")
    
    # Start Cloud Backend
    print(f"[Simulator] Starting Cloud Backend on port {CLOUD_API_PORT}...")
    try:
        cloud_process = subprocess.Popen(
            ["node", "server.js"],
            cwd=cloud_dir,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            shell=True if sys.platform == "win32" else False
        )
    except Exception as e:
        print(f"[ERROR] Failed to start Cloud Backend: {e}")
        sys.exit(1)
        
    # Start Local Sync Service
    print(f"[Simulator] Starting Local Sync Service on port {LOCAL_API_PORT}...")
    try:
        edge_process = subprocess.Popen(
            ["node", "server.js"],
            cwd=edge_dir,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            shell=True if sys.platform == "win32" else False
        )
    except Exception as e:
        print(f"[ERROR] Failed to start Local Sync Service: {e}")
        stop_servers()
        sys.exit(1)
        
    # Give servers 2 seconds to initialize
    time.sleep(2)
    print("[Simulator] Servers successfully initiated.")

def stop_servers():
    global edge_process, cloud_process
    print("\n[Simulator] Shutting down backend processes...")
    
    if edge_process:
        print("[Simulator] Stopping Local Sync Service...")
        if sys.platform == "win32":
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(edge_process.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            edge_process.terminate()
            
    if cloud_process:
        print("[Simulator] Stopping Cloud Backend...")
        if sys.platform == "win32":
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(cloud_process.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            cloud_process.terminate()
            
    print("[Simulator] Cleanup complete.")

def make_request(port, method, path, body=None):
    try:
        conn = http.client.HTTPConnection("localhost", port, timeout=3)
        headers = {"Content-Type": "application/json"}
        payload = json.dumps(body) if body else ""
        conn.request(method, path, payload, headers)
        res = conn.getresponse()
        data = res.read().decode()
        conn.close()
        return json.loads(data) if res.status in (200, 201) else {"error": data, "status": res.status}
    except Exception as e:
        return {"error": str(e)}

def print_banner():
    print("=" * 65)
    print("      💊 PharmaEdgeFlow Interactive Sync & Network Simulator 💊")
    print("=" * 65)

def fetch_status():
    sync_status = make_request(LOCAL_API_PORT, "GET", "/api/sync/status")
    if "error" in sync_status:
        return "Offline (Service Stopped)", 0, "Never"
    
    conn_state = "ONLINE" if sync_status.get("online") else "OFFLINE"
    queue_depth = sync_status.get("pending_queue_count", 0)
    last_sync = sync_status.get("last_sync", "Never")
    
    return conn_state, queue_depth, last_sync

def toggle_network(current_state):
    next_state = not (current_state == "ONLINE")
    res = make_request(LOCAL_API_PORT, "POST", "/api/sync/toggle", {"online": next_state})
    if "error" in res:
        print(f"[ERROR] Failed to toggle network: {res['error']}")
    else:
        print(f"\n[Network simulation] Changed link state to: {res.get('online', next_state) and 'ONLINE' or 'OFFLINE'}")

def generate_random_order():
    pharmacies = [
        "Jeevan Rekha Pharmacy, Patna", 
        "Gramin Med Store, Muzaffarpur", 
        "Arogya Medical, Dewas", 
        "Sanjeevani Meds, Gaya",
        "Public Welfare Clinic, Hajipur"
    ]
    medicines = ["MED-001", "MED-002", "MED-003", "MED-004", "MED-005"]
    
    customer = random.choice(pharmacies)
    items_to_order = []
    
    # Pick 1-2 random items
    num_items = random.randint(1, 2)
    selected_meds = random.sample(medicines, num_items)
    
    for med in selected_meds:
        items_to_order.append({
            "id": med,
            "qty": random.randint(5, 20)
        })
        
    payload = {
        "customer_name": customer,
        "items": items_to_order
    }
    
    res = make_request(LOCAL_API_PORT, "POST", "/api/orders", payload)
    if "error" in res:
        print(f"\n❌ [Simulator Alert] Order Rejected: {res.get('error') or res}")
    else:
        order = res.get("order", {})
        print(f"\n✅ [Simulator Alert] Order placed successfully: ID {order.get('id')} for {order.get('customer_name')}")

def trigger_manual_sync():
    print("\n[Simulator] Triggering manual database synchronization cycle...")
    res = make_request(LOCAL_API_PORT, "POST", "/api/sync/trigger")
    if "error" in res:
        print(f"❌ [Simulator Sync] Error: {res['error']}")
    elif res.get("success"):
        count = res.get("synced_count", 0)
        if count > 0:
            print(f"✅ [Simulator Sync] Synced {count} pending events to Cloud DB.")
        else:
            print("ℹ️ [Simulator Sync] Sync finished: Node already up-to-date.")
    else:
        print(f"⚠️ [Simulator Sync] Connection drop: Cloud backend not reachable.")

def launch_dashboards():
    print("\n[Simulator] Launching default web browser panels...")
    # Open local warehouse terminal
    local_ui_path = os.path.abspath(os.path.join(get_base_dir(), "edge-node", "local-ui", "index.html"))
    webbrowser.open(f"file://{local_ui_path}")
    
    # Open cloud control tower
    webbrowser.open(f"http://localhost:{CLOUD_API_PORT}")

def main():
    start_servers()
    
    # Open browser on start for ease of use
    launch_dashboards()
    
    try:
        while True:
            os.system('cls' if os.name == 'nt' else 'clear')
            print_banner()
            
            conn_state, queue_depth, last_sync = fetch_status()
            
            print(f"  Connection Link Status : {conn_state}")
            print(f"  Pending Sync Buffer    : {queue_depth} transactions")
            print(f"  Last Successful Sync   : {last_sync}")
            print("=" * 65)
            print("  [1] Toggle Network Link (Simulate Drops)")
            print("  [2] Generate Mock Order (Adds to local warehouse queue)")
            print("  [3] Force Sync Database (Instantly runs replication)")
            print("  [4] Open Dashboard browser views")
            print("  [5] Exit & Stop Servers")
            print("=" * 65)
            
            choice = input("Enter choice [1-5]: ").strip()
            
            if choice == "1":
                toggle_network(conn_state)
                time.sleep(1.5)
            elif choice == "2":
                generate_random_order()
                time.sleep(2)
            elif choice == "3":
                trigger_manual_sync()
                time.sleep(2)
            elif choice == "4":
                launch_dashboards()
                time.sleep(1)
            elif choice == "5":
                break
            else:
                print("Invalid choice, please select 1-5.")
                time.sleep(1)
                
    except KeyboardInterrupt:
        pass
    finally:
        stop_servers()

if __name__ == "__main__":
    main()
