import os
import sys
import time
import json
import urllib.request

PRIMARY_IP = "192.168.1.10"
BACKUP_IP = "192.168.2.20"
DNS_RECORD_FILE = "mock_dns_record.txt"
DNS_LOG_FILE = "dns_failover.log"

HEALTH_CHECK_URL = "http://localhost:5000/api/sync/status"
CHECK_INTERVAL_SEC = 5
FAILOVER_THRESHOLD = 3   # 15 seconds of outage
RECOVERY_THRESHOLD = 2   # 10 seconds of recovery

state = {
    "status": "primary",  # primary, failover
    "consecutive_failures": 0,
    "consecutive_successes": 0
}

def log_dns_change(event_type, description):
    log_line = f"[{time.strftime('%Y-%m-%d %H:%M:%S', time.gmtime())}] {event_type} - {description}\n"
    with open(DNS_LOG_FILE, "a") as f:
        f.write(log_line)
    print(f"[DNS LOG] {event_type} - {description}")

def update_dns_record(ip):
    with open(DNS_RECORD_FILE, "w") as f:
        f.write(ip)
    print(f"[DNS Resolver] Record updated to point to IP: {ip}")

def check_link_health():
    try:
        # Check edge node status endpoint
        req = urllib.request.Request(HEALTH_CHECK_URL, method="GET")
        with urllib.request.urlopen(req, timeout=3) as res:
            data = json.loads(res.read().decode())
            # If the link config itself is offline, count as outage
            if not data.get("online", True):
                return False
            return True
    except Exception:
        # Network timeout or server down counts as outage
        return False

def main():
    # Clean previous logs and records
    if os.path.exists(DNS_RECORD_FILE):
        os.remove(DNS_RECORD_FILE)
    if os.path.exists(DNS_LOG_FILE):
        os.remove(DNS_LOG_FILE)
        
    print("====================================================")
    print(" Automated DNS Failover Mechanism Daemon Starting...")
    print(f" Primary Link IP: {PRIMARY_IP} | Backup Link IP: {BACKUP_IP}")
    print(f" Monitoring URL: {HEALTH_CHECK_URL}")
    print("====================================================")
    
    # Initialize DNS to Primary IP
    update_dns_record(PRIMARY_IP)
    log_dns_change("INITIALIZE", f"Pointed DNS to Primary Link ({PRIMARY_IP})")
    
    while True:
        is_healthy = check_link_health()
        
        if is_healthy:
            state["consecutive_failures"] = 0
            if state["status"] == "failover":
                state["consecutive_successes"] += 1
                print(f"[Monitor] Primary Link HEALTHY (Success count: {state['consecutive_successes']}/{RECOVERY_THRESHOLD})")
                if state["consecutive_successes"] >= RECOVERY_THRESHOLD:
                    state["status"] = "primary"
                    state["consecutive_successes"] = 0
                    update_dns_record(PRIMARY_IP)
                    log_dns_change("REVERT", f"Primary link restored. Pointed DNS record to {PRIMARY_IP}")
            else:
                # Keep active logging minimal to prevent bloated stdout
                pass
        else:
            state["consecutive_successes"] = 0
            if state["status"] == "primary":
                state["consecutive_failures"] += 1
                print(f"[Monitor] Primary Link OUTAGE (Failure count: {state['consecutive_failures']}/{FAILOVER_THRESHOLD})")
                if state["consecutive_failures"] >= FAILOVER_THRESHOLD:
                    state["status"] = "failover"
                    state["consecutive_failures"] = 0
                    update_dns_record(BACKUP_IP)
                    log_dns_change("FAILOVER", f"Primary link outage detected. Re-routed DNS record to Backup Link ({BACKUP_IP})")
            else:
                print("[Monitor] Link is down, currently running on Backup Link...")
                
        time.sleep(CHECK_INTERVAL_SEC)

if __name__ == "__main__":
    main()
