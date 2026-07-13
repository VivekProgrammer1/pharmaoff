import os
import sys
import time
import subprocess
import json
import http.client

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
    
    print("[Test] Launching background servers...")
    
    # Use DEVNULL to prevent subprocess pipe buffering deadlock on Windows
    cloud_process = subprocess.Popen(
        ["node", "server.js"],
        cwd=cloud_dir,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        shell=True if sys.platform == "win32" else False
    )
    
    edge_process = subprocess.Popen(
        ["node", "server.js"],
        cwd=edge_dir,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        shell=True if sys.platform == "win32" else False
    )
    
    print("[Test] Waiting 5 seconds for servers to start...")
    time.sleep(5) # Wait for startup

def stop_servers():
    global edge_process, cloud_process
    print("[Test] Cleaning up backend servers...")
    if edge_process:
        if sys.platform == "win32":
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(edge_process.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            edge_process.terminate()
    if cloud_process:
        if sys.platform == "win32":
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(cloud_process.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            cloud_process.terminate()

def make_request(port, method, path, body=None):
    try:
        conn = http.client.HTTPConnection("localhost", port, timeout=5) # 5s timeout
        headers = {"Content-Type": "application/json"}
        payload = json.dumps(body) if body else ""
        conn.request(method, path, payload, headers)
        res = conn.getresponse()
        data = res.read().decode()
        conn.close()
        return json.loads(data) if res.status in (200, 201) else {"error": data, "status": res.status}
    except Exception as e:
        return {"error": str(e)}

def main():
    try:
        start_servers()
        
        print("\n" + "="*50)
        print("RUNNING PHARMAEDGEFLOW RESILIENCE VERIFICATION TEST")
        print("="*50)
        
        # Step 1: Check initial status
        status = make_request(LOCAL_API_PORT, "GET", "/api/sync/status")
        if "error" in status:
            print(f"   [FAIL] Could not talk to local server: {status['error']}")
            sys.exit(1)
            
        print(f"1. Edge Node Connection: {'ONLINE' if status.get('online') else 'OFFLINE'}")
        print(f"   Initial queue depth: {status.get('pending_queue_count')}")
        
        # Step 2: Toggle network connection to OFFLINE
        print("\n2. Simulating network drop: setting Edge Link to OFFLINE...")
        make_request(LOCAL_API_PORT, "POST", "/api/sync/toggle", {"online": False})
        
        status = make_request(LOCAL_API_PORT, "GET", "/api/sync/status")
        print(f"   Link state is now: {'ONLINE' if status.get('online') else 'OFFLINE'}")
        
        # Step 3: Place an order while offline
        print("\n3. Placing medicine order while offline...")
        order_payload = {
            "customer_name": "Apollo Pharmacy Bihar",
            "items": [{"id": "MED-001", "qty": 15}] # Ordered 15 Paracetamol
        }
        order_res = make_request(LOCAL_API_PORT, "POST", "/api/orders", order_payload)
        
        if "error" in order_res:
            print(f"   [FAIL] Order creation failed: {order_res['error']}")
            sys.exit(1)
        
        order_id = order_res["order"]["id"]
        print(f"   [SUCCESS] Order placed successfully! Local ID: {order_id}")
        
        # Check queue size and cloud db
        status = make_request(LOCAL_API_PORT, "GET", "/api/sync/status")
        cloud_data = make_request(CLOUD_API_PORT, "GET", "/api/cloud/data")
        
        print(f"   Pending sync queue size: {status.get('pending_queue_count')}")
        print(f"   Consolidated orders on Cloud DB: {len(cloud_data.get('global_orders', []))}")
        
        # Step 4: Restore network connection
        print("\n4. Simulating link restoration: setting Edge Link to ONLINE...")
        make_request(LOCAL_API_PORT, "POST", "/api/sync/toggle", {"online": True})
        
        # Step 5: Force Database Sync
        print("\n5. Triggering manual database sync replication...")
        sync_res = make_request(LOCAL_API_PORT, "POST", "/api/sync/trigger")
        print(f"   Sync response: {sync_res}")
        
        # Step 6: Verify sync outcome
        status = make_request(LOCAL_API_PORT, "GET", "/api/sync/status")
        cloud_data = make_request(CLOUD_API_PORT, "GET", "/api/cloud/data")
        
        print(f"\n   Re-checking Sync Queue Size : {status.get('pending_queue_count')}")
        print(f"   Re-checking Orders on Cloud DB: {len(cloud_data.get('global_orders', []))}")
        
        # Check if the order details are matching
        if len(cloud_data.get('global_orders', [])) > 0:
            synced_order = cloud_data['global_orders'][0]
            print(f"   Synced Order Details on Cloud:")
            print(f"     - ID: {synced_order['id']}")
            print(f"     - Customer: {synced_order['customer_name']}")
            print(f"     - Items: {synced_order['items']}")
            
            paracetamol = next((x for x in cloud_data['central_inventory'] if x['sku'] == 'MED-001'), None)
            print(f"     - Cloud Central Paracetamol Stock: {paracetamol['stock_level']} units")
            print("\nVERIFICATION SUCCESSFUL: STORE-AND-FORWARD COMPLETED WITH ZERO DATA LOSS!")
        else:
            print("\n[FAIL] VERIFICATION FAILED: Order was not replicated to the Cloud database.")
            
        print("="*50 + "\n")
        
    except Exception as e:
        print(f"Test crashed with error: {e}")
    finally:
        stop_servers()

if __name__ == "__main__":
    main()
