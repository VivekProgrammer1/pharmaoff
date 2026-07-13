import os
import sys
import json
import sqlite3
import zlib
import base64
import time
import urllib.request
from http.server import HTTPServer, BaseHTTPRequestHandler
from threading import Thread

PORT = 5002
DB_PATH = "notifications.db"
CONFIG = {"online": True}

# Initialize Database Schema
def init_db():
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS notification_queue (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            event_type TEXT NOT NULL, -- build, deploy
            status TEXT NOT NULL, -- success, failure
            payload TEXT NOT NULL, -- JSON payload
            sms_text TEXT NOT NULL, -- Compact SMS representation
            compressed_payload TEXT NOT NULL, -- Compressed Base64 representation
            delivery_status TEXT NOT NULL DEFAULT 'pending', -- pending, sent, failed
            attempts INTEGER DEFAULT 0,
            failure_reason TEXT,
            created_at TEXT NOT NULL
        )
    """)
    conn.commit()
    conn.close()

# Format Compact Bandwidth-Efficient Layouts
def format_sms(event_type, status, repo, branch, commit_hash, author):
    # Shorten status and event type
    evt = "B" if event_type.lower() == "build" else "D"
    stat = "OK" if status.lower() == "success" else "FAIL"
    sh_commit = commit_hash[:7] if commit_hash else "xxxxxxx"
    
    # Abbreviated SMS: Max 160 chars (typically under 60 bytes)
    # E.g. "PF-CI: D-OK | main | c7f1a9 | vvivek"
    return f"PF-CI: {evt}-{stat} | {branch} | {sh_commit} | {author}"

def compress_payload(payload_dict):
    # Compact JSON representation
    raw_json = json.dumps(payload_dict, separators=(',', ':'))
    # Compress with zlib
    compressed = zlib.compress(raw_json.encode('utf-8'))
    # Encode in Base64 for safe string transport over SMS/Pager networks
    return base64.b64encode(compressed).decode('utf-8')

# Mock Delivery Gateway
def deliver_notification(sms_text, compressed_payload):
    if not CONFIG["online"]:
        raise Exception("SMS/Pager network link down")
    
    # Calculate bytes saved
    raw_size = len(sms_text)
    comp_size = len(compressed_payload)
    print(f"[Gateway] Notification delivered successfully!")
    print(f"          - Content: '{sms_text}'")
    print(f"          - SMS Size: {raw_size} bytes")
    print(f"          - Compressed Pager Size: {comp_size} bytes")
    return True

# Background store-and-forward worker
def run_sync_worker():
    while True:
        try:
            if CONFIG["online"]:
                conn = sqlite3.connect(DB_PATH)
                cursor = conn.cursor()
                cursor.execute("""
                    SELECT id, sms_text, compressed_payload, attempts 
                    FROM notification_queue 
                    WHERE delivery_status = 'pending' OR delivery_status = 'failed'
                """)
                pending = cursor.fetchall()
                
                for row in pending:
                    msg_id, sms_text, compressed, attempts = row
                    try:
                        deliver_notification(sms_text, compressed)
                        cursor.execute(
                            "UPDATE notification_queue SET delivery_status = 'sent', attempts = ? WHERE id = ?",
                            (attempts + 1, msg_id)
                        )
                    except Exception as e:
                        cursor.execute(
                            "UPDATE notification_queue SET delivery_status = 'failed', attempts = ?, failure_reason = ? WHERE id = ?",
                            (attempts + 1, str(e), msg_id)
                        )
                conn.commit()
                conn.close()
        except Exception as err:
            print(f"[Worker Error] {err}")
        time.sleep(5)

# REST HTTP Server Handler
class NotificationHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        # Suppress stdout logging to keep server output clean
        return

    def do_POST(self):
        content_length = int(self.headers['Content-Length'])
        body = self.rfile.read(content_length).decode('utf-8')
        
        # 1. Handle Webhook CI/CD Event
        if self.path == '/api/notify/cicd':
            try:
                data = json.loads(body)
                event_type = data.get("event", "build") # build or deploy
                status = data.get("status", "success") # success or failure
                repo = data.get("repo", "PharmaEdgeFlow")
                branch = data.get("branch", "main")
                commit_hash = data.get("commit", "")
                author = data.get("author", "developer")
                
                # Format to bandwidth-efficient types
                sms_text = format_sms(event_type, status, repo, branch, commit_hash, author)
                compressed = compress_payload(data)
                
                # Insert into durable queue
                conn = sqlite3.connect(DB_PATH)
                cursor = conn.cursor()
                cursor.execute("""
                    INSERT INTO notification_queue (event_type, status, payload, sms_text, compressed_payload, created_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                """, (event_type, status, body, sms_text, compressed, new_time_str()))
                msg_id = cursor.lastrowid
                conn.commit()
                conn.close()
                
                # Trigger real-time delivery attempt immediately
                delivered = False
                error_msg = None
                try:
                    deliver_notification(sms_text, compressed)
                    conn = sqlite3.connect(DB_PATH)
                    cursor = conn.cursor()
                    cursor.execute("UPDATE notification_queue SET delivery_status = 'sent', attempts = 1 WHERE id = ?", (msg_id,))
                    conn.commit()
                    conn.close()
                    delivered = True
                except Exception as e:
                    error_msg = str(e)
                    conn = sqlite3.connect(DB_PATH)
                    cursor = conn.cursor()
                    cursor.execute("UPDATE notification_queue SET delivery_status = 'failed', attempts = 1, failure_reason = ? WHERE id = ?", (error_msg, msg_id))
                    conn.commit()
                    conn.close()
                
                res_body = {
                    "message": "CI/CD Notification queued",
                    "id": msg_id,
                    "delivered": delivered,
                    "sms_format": sms_text,
                    "compressed_size_bytes": len(compressed)
                }
                if error_msg:
                    res_body["error"] = error_msg
                
                self.send_response(201)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps(res_body).encode('utf-8'))
            except Exception as err:
                self.send_response(500)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps({"error": str(err)}).encode('utf-8'))
                
        # 2. Toggle Network online/offline
        elif self.path == '/api/notify/toggle':
            try:
                data = json.loads(body)
                online = data.get("online", True)
                CONFIG["online"] = online
                print(f"[Network] Notification service connectivity toggled to: {'ONLINE' if online else 'OFFLINE'}")
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps({"online": online}).encode('utf-8'))
            except Exception as err:
                self.send_response(400)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps({"error": str(err)}).encode('utf-8'))
        else:
            self.send_response(404)
            self.end_headers()

    def do_GET(self):
        # 3. Query history
        if self.path == '/api/notify/history':
            try:
                conn = sqlite3.connect(DB_PATH)
                conn.row_factory = sqlite3.Row
                cursor = conn.cursor()
                cursor.execute("SELECT * FROM notification_queue ORDER BY id DESC")
                rows = cursor.fetchall()
                history = [dict(row) for row in rows]
                conn.close()
                
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps(history).encode('utf-8'))
            except Exception as err:
                self.send_response(500)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps({"error": str(err)}).encode('utf-8'))
        elif self.path == '/metrics':
            try:
                conn = sqlite3.connect(DB_PATH)
                cursor = conn.cursor()
                
                # Fetch queue depth
                cursor.execute("SELECT COUNT(*) FROM notification_queue WHERE delivery_status = 'pending'")
                queue_depth = cursor.fetchone()[0]
                
                # Fetch delivery counts
                cursor.execute("SELECT COUNT(*) FROM notification_queue WHERE delivery_status = 'sent'")
                sent_count = cursor.fetchone()[0]
                cursor.execute("SELECT COUNT(*) FROM notification_queue WHERE delivery_status = 'failed'")
                failed_count = cursor.fetchone()[0]
                
                # Calculate bytes
                cursor.execute("SELECT SUM(length(payload)), SUM(length(sms_text)), SUM(length(compressed_payload)) FROM notification_queue")
                row = cursor.fetchone()
                raw_bytes = row[0] or 0
                sms_bytes = row[1] or 0
                compressed_bytes = row[2] or 0
                
                conn.close()
                
                metrics_out = (
                    f"# HELP cicd_notifications_queued_total Current queued alerts in SQLite buffer\n"
                    f"# TYPE cicd_notifications_queued_total gauge\n"
                    f"cicd_notifications_queued_total {queue_depth}\n"
                    f"# HELP cicd_notifications_sent_total Total notifications attempted by status\n"
                    f"# TYPE cicd_notifications_sent_total counter\n"
                    f"cicd_notifications_sent_total{{status=\"sent\"}} {sent_count}\n"
                    f"cicd_notifications_sent_total{{status=\"failed\"}} {failed_count}\n"
                    f"# HELP cicd_notification_raw_bytes_total Total raw webhook JSON bytes ingested\n"
                    f"# TYPE cicd_notification_raw_bytes_total counter\n"
                    f"cicd_notification_raw_bytes_total {raw_bytes}\n"
                    f"# HELP cicd_notification_compressed_bytes_total Total compressed Base64 payload bytes\n"
                    f"# TYPE cicd_notification_compressed_bytes_total counter\n"
                    f"cicd_notification_compressed_bytes_total {compressed_bytes}\n"
                    f"# HELP cicd_notification_bytes_total Total SMS/text alert bytes transmitted\n"
                    f"# TYPE cicd_notification_bytes_total counter\n"
                    f"cicd_notification_bytes_total {sms_bytes}\n"
                )
                
                self.send_response(200)
                self.send_header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
                self.end_headers()
                self.wfile.write(metrics_out.encode('utf-8'))
            except Exception as err:
                self.send_response(500)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps({"error": str(err)}).encode('utf-8'))
        else:
            self.send_response(404)
            self.end_headers()

def new_time_str():
    return time.strftime('%Y-%m-%d %H:%M:%S', time.gmtime())

def main():
    init_db()
    # Clean old logs if exist
    conn = sqlite3.connect(DB_PATH)
    conn.cursor().execute("DELETE FROM notification_queue")
    conn.commit()
    conn.close()
    
    # Spawn background worker
    worker_thread = Thread(target=run_sync_worker, daemon=True)
    worker_thread.start()
    
    server = HTTPServer(('localhost', PORT), NotificationHandler)
    print(f"====================================================")
    print(f" Low-Bandwidth Notification Service running on PORT {PORT}")
    print(f" Durable Store: {DB_PATH}")
    print(f" SMS Endpoint: http://localhost:{PORT}/api/notify/cicd")
    print(f"====================================================")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()

if __name__ == "__main__":
    main()
