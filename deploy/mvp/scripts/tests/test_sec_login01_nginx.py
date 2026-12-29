"""SEC-LOGIN-01: real unprivileged Nginx, mock upstream, loopback only.

Uses the exact repository snippets; the enforcement variant is a temporary
copy with dry run disabled. No production paths, credentials, DB or services.
Run on Linux with nginx 1.17.6+ and Python 3.
"""
from contextlib import contextmanager
import json
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import shutil
import socket
import subprocess
import time
import unittest

NGINX = shutil.which("nginx")
SNIPPETS = Path(__file__).resolve().parents[2] / "nginx"


class MockUpstream(BaseHTTPRequestHandler):
    def reply(self):
        # No real credentials: this mock intentionally returns a fixed status.
        length = int(self.headers.get("Content-Length", "0"))
        if length:
            self.rfile.read(length)
        path = self.path.split("?", 1)[0]
        if path.rstrip("/") == "/api/auth/login":
            status = 401 if self.command == "POST" else 405
        elif path == "/api/auth/me":
            status = 401
        elif path == "/api/auth/logout":
            status = 204
        else:
            status = 200
        body = b"" if status == 204 else b"{}"
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if body:
            self.wfile.write(body)

    do_GET = do_POST = do_OPTIONS = reply

    def log_message(self, *_args):
        pass


def free_loopback_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def request(port, method, path, *, source="127.0.0.1", host="vinto.test",
            forwarded=None):
    headers = {"Host": host, "Content-Type": "application/json"}
    if forwarded:
        headers.update({"X-Forwarded-For": forwarded, "X-Real-IP": forwarded})
    conn = HTTPConnection("127.0.0.1", port, timeout=5,
                          source_address=(source, 0))
    try:
        conn.request(method, path, body=b"{}" if method == "POST" else None,
                     headers=headers)
        resp = conn.getresponse()
        resp.read()
        return resp.status, resp.getheader("WWW-Authenticate")
    finally:
        conn.close()


@contextmanager
def isolated_proxy(enforce):
    with TemporaryDirectory(prefix="vinto-sec-login01-") as directory:
        root = Path(directory)
        (root / "http.inc").write_text(
            (SNIPPETS / "sec-login01-http.inc").read_text()
        )
        observe = (SNIPPETS / "sec-login01-observe.inc").read_text()
        path = "/var/log/nginx/vinto-mvp-login-observe.log"
        assert observe.count(path) == 1
        (root / "observe.inc").write_text(
            observe.replace(path, str(root / "login-observe.log"))
        )
        api = (SNIPPETS / "sec-login01-api.inc").read_text()
        assert api.count("limit_req_dry_run on;") == 1, "default must observe"
        (root / "api.inc").write_text(
            api.replace("limit_req_dry_run on;", "limit_req_dry_run off;")
            if enforce else api
        )
        upstream = ThreadingHTTPServer(("127.0.0.1", 0), MockUpstream)
        thread = Thread(target=upstream.serve_forever, daemon=True)
        thread.start()
        port = free_loopback_port()
        backend = upstream.server_address[1]
        # Dedicated process, paths and synthetic virtual hosts. No real-IP
        # configuration: forged forwarding headers must not select a new key.
        config = f"""
worker_processes 1;
pid "{root}/nginx.pid";
error_log "{root}/error.log" error;
events {{ worker_connections 128; }}
http {{
    log_format limit_test '$host $request_method $uri $status $limit_req_status';
    access_log "{root}/access.log" limit_test;
    client_body_temp_path "{root}/client";
    proxy_temp_path "{root}/proxy";
    fastcgi_temp_path "{root}/fastcgi";
    uwsgi_temp_path "{root}/uwsgi";
    scgi_temp_path "{root}/scgi";
    include "{root}/http.inc";
    server {{
        listen 127.0.0.1:{port};
        server_name vinto.test;
        # Preserve the inherited general log explicitly at this level.
        access_log "{root}/access.log" limit_test;
        include "{root}/observe.inc";
        location /api/ {{
            include "{root}/api.inc";
            proxy_pass http://127.0.0.1:{backend};
        }}
        location = /health {{
            add_header WWW-Authenticate 'Basic realm="test"' always;
            return 401;
        }}
        location = /api/health {{
            add_header WWW-Authenticate 'Basic realm="test"' always;
            return 401;
        }}
        location / {{ proxy_pass http://127.0.0.1:{backend}; }}
    }}
    server {{
        listen 127.0.0.1:{port};
        server_name other.test;
        location / {{ proxy_pass http://127.0.0.1:{backend}; }}
    }}
}}
"""
        (root / "nginx.conf").write_text(config)
        command = [NGINX, "-p", f"{root}/", "-c", "nginx.conf", "-e", "stderr"]
        process = None
        try:
            subprocess.run(command + ["-t"], check=True, timeout=15)
            process = subprocess.Popen(
                command + ["-g", "daemon off; master_process off;"],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
            deadline = time.monotonic() + 5
            while True:
                if process.poll() is not None:
                    raise RuntimeError((root / "error.log").read_text())
                try:
                    if request(port, "GET", "/ready")[0] == 200:
                        break
                except OSError:
                    pass
                if time.monotonic() > deadline:
                    raise TimeoutError("isolated nginx did not start")
                time.sleep(0.05)
            yield port, root
        finally:
            if process is not None and process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=5)
            upstream.shutdown()
            upstream.server_close()
            thread.join(timeout=5)


class LoginRateLimitTests(unittest.TestCase):
    def test_snippets_use_only_peer_and_login_key(self):
        self.assertIsNotNone(NGINX, "real nginx is required, not a skipped test")
        http = (SNIPPETS / "sec-login01-http.inc").read_text()
        api = (SNIPPETS / "sec-login01-api.inc").read_text()
        self.assertIn("$binary_remote_addr", http)
        self.assertNotIn("$http_x_forwarded_for", http)
        self.assertIn('default "";', http)
        self.assertIn("limit_req_status 429;", api)
        self.assertIn("limit_req_dry_run on;", api)

    def test_default_observes_without_rejecting(self):
        with isolated_proxy(enforce=False) as (port, root):
            for _ in range(40):
                self.assertEqual(request(port, "POST", "/api/auth/login"), (401, None))
            # A query and forged forwarding header must not leak or change IP.
            self.assertEqual(request(port, "POST", "/api/auth/login/?secret=private-query",
                                     forwarded="198.51.100.91"), (401, None))
            for method, path, code in [
                ("GET", "/", 200),
                ("GET", "/api/auth/me", 401),
                ("GET", "/api/auth/login", 405),
                ("OPTIONS", "/api/auth/login", 405),
                ("POST", "/api/auth/logout", 204),
                ("POST", "/api/offline/captures/sync", 200),
                ("GET", "/api/reports", 200),
            ]:
                self.assertEqual(request(port, method, path), (code, None))
            self.assertEqual(request(port, "POST", "/api/auth/login",
                                     host="other.test"), (401, None))

            general = (root / "access.log").read_text()
            self.assertIn("REJECTED_DRY_RUN", general)
            self.assertNotIn(" 429 ", general)
            self.assertIn("vinto.test GET /api/reports 200", general)
            self.assertIn("vinto.test POST /api/offline/captures/sync 200", general)
            self.assertIn("other.test POST /api/auth/login 401", general)
            observed = (root / "login-observe.log").read_text()
            rows = [json.loads(line) for line in observed.splitlines()]
            self.assertEqual(len(rows), 41)
            self.assertTrue(all(set(row) == {"ip", "time", "epoch", "method", "uri", "status", "limit"}
                                for row in rows))
            self.assertTrue(all(row["ip"] == "127.0.0.1" and row["method"] == "POST"
                                and row["status"] == "401"
                                and row["uri"] in {"/api/auth/login", "/api/auth/login/"}
                                for row in rows))
            self.assertIn("PASSED", {row["limit"] for row in rows})
            self.assertIn("REJECTED_DRY_RUN", {row["limit"] for row in rows})
            self.assertNotIn("REJECTED", {row["limit"] for row in rows})
            self.assertNotIn("private-query", observed)
            self.assertNotIn("198.51.100.91", observed)
            self.assertNotIn("limiting requests", (root / "error.log").read_text())

    def test_enforcement_is_only_login_and_uses_peer_not_headers(self):
        with isolated_proxy(enforce=True) as (port, root):
            codes = [request(port, "POST", "/api/auth/login",
                             forwarded=f"198.51.100.{i+1}")[0]
                     for i in range(40)]
            self.assertIn(401, codes)
            self.assertIn(429, codes)
            self.assertTrue(all(code in {401, 429} for code in codes))
            # Same peer, query string or trailing slash: cannot get a new budget.
            self.assertEqual(request(port, "POST", "/api/auth/login?test=1"), (429, None))
            self.assertEqual(request(port, "POST", "/api/auth/login/"), (429, None))
            # A distinct peer has an independent bucket.
            self.assertEqual(request(port, "POST", "/api/auth/login",
                                     source="127.0.0.2"), (401, None))
            # Exhaustion must not change any unrelated route or method,
            # including the offline receiver, logout or another virtual host.
            for _ in range(30):
                for method, path, code in [
                    ("GET", "/", 200),
                    ("GET", "/api/auth/me", 401),
                    ("GET", "/api/auth/login", 405),
                    ("OPTIONS", "/api/auth/login", 405),
                    ("POST", "/api/auth/logout", 204),
                    ("POST", "/api/offline/captures/sync", 200),
                    ("GET", "/api/reports", 200),
                ]:
                    self.assertEqual(request(port, method, path), (code, None))
                self.assertEqual(request(port, "POST", "/api/auth/login",
                                         host="other.test"), (401, None))
            self.assertEqual(request(port, "GET", "/health"),
                             (401, 'Basic realm="test"'))
            self.assertEqual(request(port, "GET", "/api/health"),
                             (401, 'Basic realm="test"'))
            self.assertIn(" 429 REJECTED", (root / "access.log").read_text())
            rows = [json.loads(line) for line in (root / "login-observe.log").read_text().splitlines()]
            self.assertTrue(any(row["status"] == "429" and row["limit"] == "REJECTED" for row in rows))
            self.assertTrue(any(row["ip"] == "127.0.0.2" and row["status"] == "401" for row in rows))
            self.assertEqual(len(rows), 43)


if __name__ == "__main__":
    unittest.main(verbosity=2)
