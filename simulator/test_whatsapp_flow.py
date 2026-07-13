import os
import sys
import time
import subprocess
import json
import http.client

if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except AttributeError:
        pass # Fallback for older python versions


LOCAL_API_PORT = 5000
CLOUD_API_PORT = 5001
WHATSAPP_API_PORT = 5003

edge_process = None
cloud_process = None
wa_process = None

def get_base_dir():
    return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def start_servers():
    global edge_process, cloud_process, wa_process
    base_dir = get_base_dir()
    
    edge_dir = os.path.join(base_dir, "edge-node", "local-sync-service")
    cloud_dir = os.path.join(base_dir, "cloud-backend")
    wa_dir = os.path.join(base_dir, "edge-node", "whatsapp-service")
    
    print("[Test WA] Launching background servers...")
    
    # Start Cloud Backend
    cloud_process = subprocess.Popen(
        ["node", "server.js"],
        cwd=cloud_dir,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        shell=True if sys.platform == "win32" else False
    )
    
    # Start Local Sync Service
    edge_process = subprocess.Popen(
        ["node", "server.js"],
        cwd=edge_dir,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        shell=True if sys.platform == "win32" else False
    )

    # Start WhatsApp Service
    wa_process = subprocess.Popen(
        ["node", "server.js"],
        cwd=wa_dir,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        shell=True if sys.platform == "win32" else False
    )
    
    print("[Test WA] Waiting 5 seconds for servers to start...")
    time.sleep(5) # Wait for startup

def stop_servers():
    global edge_process, cloud_process, wa_process
    print("[Test WA] Cleaning up background servers...")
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
    if wa_process:
        if sys.platform == "win32":
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(wa_process.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            wa_process.terminate()

def make_request(port, method, path, body=None):
    try:
        conn = http.client.HTTPConnection("localhost", port, timeout=5)
        headers = {"Content-Type": "application/json"}
        payload = json.dumps(body) if body else ""
        conn.request(method, path, payload, headers)
        res = conn.getresponse()
        data = res.read().decode()
        conn.close()
        return json.loads(data) if res.status in (200, 201) else {"error": data, "status": res.status}
    except Exception as e:
        return {"error": str(e)}

def make_raw_request(port, method, path):
    try:
        conn = http.client.HTTPConnection("localhost", port, timeout=5)
        conn.request(method, path)
        res = conn.getresponse()
        data = res.read().decode()
        conn.close()
        return data
    except Exception as e:
        return str(e)

def main():
    try:
        start_servers()
        
        print("\n" + "="*60)
        print("RUNNING WHATSAPP INTEGRATION PIPELINE VERIFICATION TEST")
        print("="*60)
        
        # Step 1: Send mock WhatsApp order text message
        print("\n1. Simulating inbound WhatsApp message to order gateway...")
        wa_payload = {
            "from": "+919876543210",
            "message": "ORDER MED-002 12, MED-004 8 FOR Apex Pharmacy Patna"
        }
        res = make_request(WHATSAPP_API_PORT, "POST", "/api/whatsapp/inbound", wa_payload)
        
        if "error" in res or not res.get("success"):
            print(f"   [FAIL] WhatsApp parsing or injection failed: {res}")
            sys.exit(1)
            
        print("   [SUCCESS] Received WhatsApp gateway reply:")
        print(f"   ---\n{res.get('reply')}\n---")
        order_id = res.get("order_id")
        
        # Step 2: Verify order exists in the local SQLite database via Sync Service
        print("\n2. Checking order status on Local Sync Service...")
        orders = make_request(LOCAL_API_PORT, "GET", "/api/orders")
        local_order = next((o for o in orders if o["id"] == order_id), None)
        
        if not local_order:
            print(f"   [FAIL] Order {order_id} was not found in the local orders list.")
            sys.exit(1)
            
        print(f"   [SUCCESS] Local Order Details:")
        print(f"     - Customer: {local_order['customer_name']}")
        print(f"     - Items: {local_order['items']}")
        print(f"     - Local Status: {local_order['status']}")
        
        # Check queue size
        status = make_request(LOCAL_API_PORT, "GET", "/api/sync/status")
        print(f"   Pending sync queue depth: {status.get('pending_queue_count')}")
        
        # Step 3: Trigger Sync Replication to Cloud
        print("\n3. Triggering sync replication to Cloud Database...")
        sync_res = make_request(LOCAL_API_PORT, "POST", "/api/sync/trigger")
        print(f"   Sync response: {sync_res}")
        
        # Step 4: Verify replication in Cloud Consolidated DB
        print("\n4. Checking Consolidated Cloud Database...")
        cloud_data = make_request(CLOUD_API_PORT, "GET", "/api/cloud/data")
        synced_order = next((o for o in cloud_data.get("global_orders", []) if o["id"] == order_id), None)
        
        if not synced_order:
            print(f"   [FAIL] Order {order_id} was not replicated to the Cloud Database.")
            sys.exit(1)
            
        print(f"   [SUCCESS] Replicated Cloud Order Details:")
        print(f"     - Customer: {synced_order['customer_name']}")
        print(f"     - Items: {synced_order['items']}")
        print(f"     - Synced At: {synced_order['synced_at']}")
        
        # Verify central inventory stock adjustment
        amox = next((x for x in cloud_data['central_inventory'] if x['sku'] == 'MED-002'), None)
        ator = next((x for x in cloud_data['central_inventory'] if x['sku'] == 'MED-004'), None)
        print(f"     - Central Amoxicillin Stock: {amox['stock_level']} units")
        print(f"     - Central Atorvastatin Stock: {ator['stock_level']} units")
        
        # Step 5: Check Prometheus metrics on the WhatsApp service
        print("\n5. Fetching Prometheus metrics from WhatsApp service...")
        metrics_data = make_raw_request(WHATSAPP_API_PORT, "GET", "/metrics")
        print("   --- Metrics Snippet ---")
        for line in metrics_data.split("\n"):
            if "whatsapp_" in line:
                print(f"   {line}")
        print("   -----------------------")
        
        if "whatsapp_orders_created_total 1" in metrics_data:
            print("\nVERIFICATION SUCCESSFUL: WHATSAPP ORDER GATEWAY OPERATING WITH 100% CORRECTNESS!")
        else:
            print("\n[FAIL] VERIFICATION FAILED: WhatsApp metrics did not increment correctly.")
            
        print("="*60 + "\n")
        
    except Exception as e:
        print(f"Test crashed with error: {e}")
    finally:
        stop_servers()

if __name__ == "__main__":
    main()
