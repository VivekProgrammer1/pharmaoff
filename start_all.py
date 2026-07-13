import os
import sys
import time
import subprocess
import signal

processes = []

def signal_handler(sig, frame):
    print("\n[Orchestrator] Shutting down all services gracefully...")
    for p, name in processes:
        print(f"[Orchestrator] Terminating {name} (PID: {p.pid})...")
        if sys.platform == "win32":
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(p.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            p.terminate()
    print("[Orchestrator] All services stopped.")
    sys.exit(0)

def spawn_service(cmd, name, cwd):
    print(f"[Orchestrator] Starting {name}...")
    p = subprocess.Popen(
        cmd,
        cwd=cwd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        bufsize=1,
        shell=True if sys.platform == "win32" else False
    )
    processes.append((p, name))
    return p

def main():
    signal.signal(signal.SIGINT, signal_handler)
    signal.signal(signal.SIGTERM, signal_handler)

    base_dir = os.path.dirname(os.path.abspath(__file__))
    
    # 1. Start Central Cloud Serverless Ingest (Port 5001)
    cloud_dir = os.path.join(base_dir, "cloud-backend")
    spawn_service(["node", "server.js"], "Cloud Ingest Service (Port 5001)", cloud_dir)
    
    # 2. Start Local Sync & Order Queue Service (Port 5000)
    edge_dir = os.path.join(base_dir, "edge-node", "local-sync-service")
    spawn_service(["node", "server.js"], "Edge Sync Service (Port 5000)", edge_dir)
    
    # 3. Start Low-Bandwidth Notification Service (Port 5002)
    spawn_service(["python", "infrastructure/notifications/notification_service.py"], "CI/CD Notification Service (Port 5002)", base_dir)
    
    # 4. Start Automated DNS Failover Daemon
    spawn_service(["python", "simulator/dns_failover.py"], "DNS Failover Daemon", base_dir)

    # 5. Start WhatsApp Integration Service (Port 5003)
    whatsapp_dir = os.path.join(base_dir, "edge-node", "whatsapp-service")
    spawn_service(["node", "server.js"], "WhatsApp Integration Service (Port 5003)", whatsapp_dir)

    print("\n" + "="*60)
    print(" PharmaEdgeFlow Integrated Orchestrator Online")
    print(" - Cloud Ingest Dashboard: http://localhost:5001")
    print(" - Local Edge Sync Node:  http://localhost:5000")
    print(" - Notification System:  http://localhost:5002")
    print(" - WhatsApp Order Gateway: http://localhost:5003")
    print(" - DNS Failover Daemon:   Running in background")
    print(" Press Ctrl+C to terminate all services.")
    print("="*60 + "\n")

    # Keep orchestrator alive and pipe stdout
    try:
        while True:
            for p, name in processes:
                # Non-blocking read of stdout
                if p.poll() is not None:
                    print(f"[Orchestrator] Warning: {name} terminated unexpectedly with code {p.returncode}.")
                    signal_handler(None, None)
            time.sleep(1)
    except KeyboardInterrupt:
        signal_handler(None, None)

if __name__ == "__main__":
    main()
