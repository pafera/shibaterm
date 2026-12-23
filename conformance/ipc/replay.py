#!/usr/bin/env python3
"""IPC replay.

Boots the release binary against a temp HOME + seeded temp data dir, drives
the real WS wire (handshake, static files, invoke round-trips incl. error
shapes, PTY channel claim), asserts shapes, SIGTERMs clean exit. Stdlib
only: the WS client below is a minimal RFC6455 implementation (masked
client frames, fragmentation reassembly, ping->pong, close).

  python3 conformance/ipc/replay.py [--binary target/shiba/release/shibaterm]

Requires a release build and gui/dist (FAILs clearly when either is
missing). Never runs against the
real HOME: HOME and SHIBATERM_DATA_DIR are asserted under the temp root.
"""
import argparse
import base64
import hashlib
import http.client
import json
import os
import re
import select
import shutil
import signal
import socket
import sqlite3
import struct
import subprocess
import sys
import tempfile
import time

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GUI_AT_RE = re.compile(r"^GUI at http://127\.0\.0\.1:(\d+)/#label=main$")
CONFIG_KEYS = {
    "session_discovery", "terminals", "transcripts", "sidebar", "colors",
    "projects", "notifications", "appearance", "terminal_permissions",
    "shortcuts", "actions", "pricing", "budgets", "ai_tools",
    "claude_code", "remote_hosts", "warn_when_remote_dir_is_busy",
    "dormancy", "updates",
}
RESULTS = []


def record(name, ok, detail=""):
    RESULTS.append((name, "PASS" if ok else "FAIL", detail))
    print(f"{'PASS' if ok else 'FAIL'} {name}" + (f" -- {detail}" if detail and not ok else ""))


def record_disabled(name, reason):
    RESULTS.append((name, "DISABLED", reason))
    print(f"DISABLED {name} -- {reason}")


class WsClient:
    def __init__(self, sock, leftover=b""):
        self.sock, self.buf = sock, leftover
        self.events, self.binary = [], []

    def _fill(self, n):
        while len(self.buf) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise EOFError("ws closed by server")
            self.buf += chunk

    def _read_frame(self):
        self._fill(2)
        b0, b1 = self.buf[0], self.buf[1]
        fin, op, masked, ln = b0 >> 7, b0 & 0xF, b1 >> 7, b1 & 0x7F
        off = 2
        if ln == 126:
            self._fill(4); ln = struct.unpack(">H", self.buf[2:4])[0]; off = 4
        elif ln == 127:
            self._fill(10); ln = struct.unpack(">Q", self.buf[2:10])[0]; off = 10
        mask = None
        if masked:
            self._fill(off + 4); mask = self.buf[off:off + 4]; off += 4
        self._fill(off + ln)
        payload, self.buf = self.buf[off:off + ln], self.buf[off + ln:]
        if mask:
            payload = bytes(c ^ mask[i % 4] for i, c in enumerate(payload))
        return fin, op, payload

    def _send_frame(self, opcode, payload):
        mask = os.urandom(4)
        hdr = bytearray([0x80 | opcode])
        ln = len(payload)
        if ln < 126: hdr.append(0x80 | ln)
        elif ln < 65536: hdr.append(0x80 | 126); hdr += struct.pack(">H", ln)
        else: hdr.append(0x80 | 127); hdr += struct.pack(">Q", ln)
        hdr += mask
        self.sock.sendall(bytes(hdr) + bytes(c ^ mask[i % 4] for i, c in enumerate(payload)))

    def send_text(self, text):
        self._send_frame(1, text.encode())

    def recv_message(self, timeout=10):
        self.sock.settimeout(timeout)
        data, opcode = b"", None
        while True:
            fin, op, payload = self._read_frame()
            if op == 8: return ("close", payload)
            if op == 9: self._send_frame(10, payload); continue
            if op == 10: continue
            if op in (1, 2): opcode, data = op, payload
            elif op == 0: data += payload
            else: raise ValueError(f"unexpected ws opcode {op}")
            if fin: return ("text", data.decode()) if opcode == 1 else ("binary", data)

    def invoke(self, req_id, cmd, args, timeout=15):
        self.send_text(json.dumps({"id": req_id, "cmd": cmd, "args": args}))
        while True:
            kind, value = self.recv_message(timeout)
            if kind == "binary": self.binary.append(value); continue
            if kind == "close": return {"closed": value.hex()}
            frame = json.loads(value)
            if frame.get("id") == req_id: return frame
            self.events.append(frame)

    def close(self):
        try: self._send_frame(8, b"")
        except OSError: pass
        self.sock.close()


def ws_connect(port, token):
    key = base64.b64encode(os.urandom(16)).decode()
    sock = socket.create_connection(("127.0.0.1", port), timeout=10)
    sock.sendall((f"GET /ipc?token={token}&label=main HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n"
                  f"Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {key}\r\n"
                  f"Sec-WebSocket-Version: 13\r\nOrigin: http://127.0.0.1:{port}\r\n\r\n").encode())
    resp = b""
    while b"\r\n\r\n" not in resp:
        chunk = sock.recv(4096)
        if not chunk: raise EOFError("server closed during ws handshake")
        resp += chunk
    head, rest = resp.split(b"\r\n\r\n", 1)
    headers = {}
    for line in head.decode().split("\r\n")[1:]:
        if ":" in line:
            k, v = line.split(":", 1); headers[k.strip().lower()] = v.strip()
    want = base64.b64encode(hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
    return head.split(b"\r\n", 1)[0].decode(), headers.get("sec-websocket-accept") == want, WsClient(sock, rest)


def http_get(port, path):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    conn.request("GET", path)
    resp = conn.getresponse(); body = resp.read()
    ctype = resp.getheader("Content-Type") or ""; conn.close()
    return resp.status, ctype, body


def http_post(port, path, body, headers=None):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    conn.request("POST", path, body=body, headers=headers or {})
    resp = conn.getresponse(); data = resp.read()
    ctype = resp.getheader("Content-Type") or ""; conn.close()
    return resp.status, ctype, data


def err_text(frame):
    err = frame.get("err")
    if isinstance(err, str): return err
    if isinstance(err, dict):
        msg = err.get("details", {}).get("message")
        return msg if isinstance(msg, str) else json.dumps(err)
    return repr(err)


def err_is_bare(frame, text):
    # Not-found refusals must cross as exact bare strings (the front end
    # compares them), not merely contain the text inside a router object.
    return frame.get("err") == text


def seed_data(data):
    shutil.copy(os.path.join(ROOT, "tests/data/db/sessions.db"), data)
    for suffix in ("-wal", "-shm"):
        side = os.path.join(ROOT, "tests/data/db", f"sessions.db{suffix}")
        if os.path.exists(side): shutil.copy(side, os.path.join(data, f"sessions.db{suffix}"))
    tdir = os.path.join(data, "transcripts"); os.makedirs(tdir)
    for name in ("1.txt.gz", "2.txt.gz", "3.txt.gz", "index.db"):
        shutil.copy(os.path.join(ROOT, "tests/data/transcripts", name), tdir)
    conn = sqlite3.connect(os.path.join(data, "sessions.db"))
    try:
        project = conn.execute("SELECT MIN(id) FROM projects").fetchone()[0]
        live = conn.execute("SELECT COUNT(*) FROM sessions WHERE pid IS NOT NULL").fetchone()[0]
        # `spawn_shell` refuses a session whose cwd is not a directory
        # (pty.shiba). The fixture's cwds (`/oracle/work`) do not exist on
        # a dev machine, so repoint every seeded session at a real dir
        # under the temp HOME — the spawn needs a valid cwd, nothing more.
        home = os.path.dirname(os.path.abspath(data))
        work = os.path.join(home, "home", "work")
        os.makedirs(work, exist_ok=True)
        conn.execute("UPDATE sessions SET cwd = ?", (work,))
        conn.commit()
        seeded = conn.execute("SELECT MIN(id) FROM sessions").fetchone()[0]
    finally: conn.close()
    return project, live, seeded


def read_gui_line(proc, timeout=10):
    fd, buf, end = proc.stdout.fileno(), b"", time.time() + timeout
    while time.time() < end:
        ready, _, _ = select.select([fd], [], [], max(0.0, end - time.time()))
        if not ready: break
        chunk = os.read(fd, 4096)
        if not chunk: break
        buf += chunk
        if b"\n" in buf: return buf.split(b"\n", 1)[0].decode().strip()
    return buf.decode(errors="replace").strip()


def finish():
    passed = sum(1 for _, s, _ in RESULTS if s == "PASS")
    failed = [n for n, s, _ in RESULTS if s == "FAIL"]
    disabled = [n for n, s, _ in RESULTS if s == "DISABLED"]
    print(f"replay: {passed} PASS, {len(failed)} FAIL, {len(disabled)} DISABLED")
    if failed:
        print("replay: FAIL " + ", ".join(failed))
    elif disabled:
        print("replay: FAIL (disabled checks are failures) " + ", ".join(disabled))
    else:
        print("replay: PASS")
    return 1 if (failed or disabled) else 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--binary", default=os.path.join(ROOT, "target/shiba/release/shibaterm"))
    ap.add_argument("--dist", default=os.path.join(ROOT, "gui/dist"))
    args = ap.parse_args()
    if not os.path.exists(args.binary):
        record("binary exists", False, f"missing {args.binary}; run `shibac build --release`")
        return finish()
    record("binary exists", True)
    if not os.path.exists(os.path.join(args.dist, "index.html")):
        record("gui/dist built", False, f"missing {args.dist}/index.html; build: npm --prefix gui run build")
        return finish()
    record("gui/dist built", True)
    with tempfile.TemporaryDirectory(prefix="shibaterm-ipc-") as tmp:
        data, home = os.path.join(tmp, "data"), os.path.join(tmp, "home")
        os.makedirs(data); os.makedirs(home)
        assert home.startswith(tmp) and data.startswith(tmp)
        assert os.path.abspath(home) != os.path.abspath(os.path.expanduser("~"))
        record("temp HOME/data-dir (never real HOME)", True)
        project_id, live_ptys, seeded_session = seed_data(data)
        # SHIBATERM_DATA_DIR: src/base/paths.shiba:126. SHIBATERM_GUI_DIST: static_files::locate.
        env = {"HOME": home, "SHIBATERM_DATA_DIR": data, "SHIBATERM_GUI_DIST": args.dist,
               "TZ": "UTC", "LANG": "C", "SHELL": "/bin/zsh", "PATH": "/usr/bin:/bin", "TERM": "dumb"}
        assert env["HOME"].startswith(tmp) and env["SHIBATERM_DATA_DIR"].startswith(tmp)
        proc = subprocess.Popen([os.path.abspath(args.binary)], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        ws, port = None, None
        try:
            line = read_gui_line(proc, timeout=10)
            m = GUI_AT_RE.match(line)
            if not m:
                record("boot prints `GUI at <url>`", False, f"got {line[:200]!r}")
                return finish()
            port = int(m.group(1))
            # The boot line is tokenless; the token rides the
            # per-pid owner-only file in the data dir.
            token_path = os.path.join(data, f"gui-token-{proc.pid}.txt")
            token = ""
            for _ in range(100):
                if os.path.exists(token_path):
                    token = open(token_path).read().strip()
                    if token:
                        break
                time.sleep(0.05)
            record("launch token readable from per-pid token file", bool(token), f"path={token_path}")
            if not token:
                return finish()
            record("boot prints `GUI at <url>`", True)
            status, ctype, body = http_get(port, "/")
            record("GET / serves index", status == 200 and "text/html" in ctype and b'<div id="root">' in body, f"status={status} ctype={ctype}")
            status, _, body = http_get(port, "/ipc?label=main")
            record("GET /ipc without token -> bare 403", status == 403 and body == b"", f"status={status} body={body[:80]!r}")
            status, _, body = http_get(port, "/ipc?token=" + "0" * 64 + "&label=main")
            record("GET /ipc wrong token -> bare 403", status == 403 and body == b"", f"status={status} body={body[:80]!r}")
            status, accept_ok, ws = ws_connect(port, token)
            record("WS handshake 101 + accept", status.startswith("HTTP/1.1 101") and accept_ok, f"status={status!r} accept_ok={accept_ok}")
            # list_sessions requires projectId (router arg_i64).
            frame = ws.invoke(1, "list_sessions", {"projectId": project_id})
            ok = isinstance(frame.get("ok"), list) and all(isinstance(x, dict) and "id" in x and "status" in x for x in frame["ok"])
            record("invoke list_sessions -> ok list", ok, f"frame={str(frame)[:200]}")
            frame = ws.invoke(2, "list_sessions", {})
            record("invoke list_sessions {} -> err names projectId", "err" in frame and "projectId" in err_text(frame) and "missing required argument" in err_text(frame), f"frame={str(frame)[:200]}")
            frame = ws.invoke(3, "get_config", {})
            ok = isinstance(frame.get("ok"), dict) and CONFIG_KEYS <= set(frame["ok"])
            missing = sorted(CONFIG_KEYS - set(frame["ok"])) if isinstance(frame.get("ok"), dict) else ["<not an object>"]
            record("invoke get_config -> ok object (Config keys)", ok, f"missing={missing}")
            frame = ws.invoke(4, "nope_cmd", {})
            record("invoke unknown -> err bare string", err_is_bare(frame, "unknown command: nope_cmd"), f"frame={str(frame)[:200]}")
            frame = ws.invoke(5, "list_sessions", {"projectId": "x"})
            record("invoke bad arg type -> err mentions arg", "err" in frame and "projectId" in err_text(frame) and "must be an integer" in err_text(frame), f"frame={str(frame)[:200]}")
            frame = ws.invoke(6, "set_pty_subscriptions", {"tabIds": [], "sink": {"__channel_id": 7}})
            record("invoke set_pty_subscriptions (channel claim) -> ok", frame.get("ok") is None and "ok" in frame, f"frame={str(frame)[:200]}")
            # --- live PTY channel frame (real, or FAIL — never DISABLED) ---
            # `spawn_shell {sessionId}` (useSpawnShell.ts) returns a terminal
            # id `t`; the PTY/output key is the negative tab id `-t`
            # (pty.shiba spawn_shell: "Use negative terminal_id as PTY key";
            # usePtyDeliveryEvents claims tabIds). Claim channel 7 for `-t`,
            # write via the raw route, expect a tag-0x01 frame on channel 7
            # whose payload is an 8-byte LE session id + bytes.
            frame = ws.invoke(9, "spawn_shell", {"sessionId": seeded_session})
            term_id = frame.get("ok") if isinstance(frame.get("ok"), int) else None
            if term_id is None:
                record("live PTY channel frame", False, f"spawn_shell failed: {str(frame)[:200]}")
            else:
                tab_id = -term_id
                frame = ws.invoke(10, "set_pty_subscriptions", {"tabIds": [tab_id], "sink": {"__channel_id": 7}})
                claim_ok = frame.get("ok") is None and "ok" in frame
                status, _ctype, body = http_post(port, f"/invoke/write_pty?label=main", b"echo replay-marker\n", {"x-session-id": str(tab_id), "X-Shiba-Token": token})
                got = None
                deadline = time.time() + 10
                while time.time() < deadline and got is None:
                    for raw in ws.binary:
                        if len(raw) >= 13 and raw[0] == 1 and struct.unpack("<I", raw[1:5])[0] == 7:
                            payload = raw[5:]
                            sid = struct.unpack("<q", payload[:8])[0]
                            if sid == tab_id and len(payload) > 8:
                                got = payload[8:]
                                break
                    if got is None:
                        try:
                            kind, value = ws.recv_message(timeout=max(0.1, deadline - time.time()))
                            if kind == "binary": ws.binary.append(value)
                            elif kind == "close": break
                            else: ws.events.append(json.loads(value))
                        except (socket.timeout, TimeoutError):
                            break
                record("live PTY channel frame", claim_ok and got is not None, f"claim={claim_ok} status={status} got={got!r} body={body[:120]!r}")
            frame = ws.invoke(7, "plugin:opener|open_url", {"url": "javascript:alert(1)"})
            record("plugin opener javascript: -> err (scheme gate)", "err" in frame and "invalid URL: javascript:alert(1)" in err_text(frame), f"frame={str(frame)[:200]}")
            frame = ws.invoke(8, "plugin:nope|x", {})
            record("unknown plugin cmd -> err not-found bare string", err_is_bare(frame, "Command plugin:nope|x not found"), f"frame={str(frame)[:200]}")
            ws.close(); ws = None
        finally:
            if ws is not None: ws.close()
            if proc.poll() is None: proc.send_signal(signal.SIGTERM)
        try:
            rc = proc.wait(timeout=5)
            record("SIGTERM -> exit 0 within 5s", rc == 0, f"exit={rc}")
        except subprocess.TimeoutExpired:
            record("SIGTERM -> exit 0 within 5s", False, "still running after 5s")
            proc.kill(); proc.wait(timeout=5); return finish()
        if port is not None:
            try:
                socket.create_connection(("127.0.0.1", port), timeout=1).close()
                record("port closed after exit (no orphan server)", False, "still accepting")
            except OSError:
                record("port closed after exit (no orphan server)", True)
    return finish()


if __name__ == "__main__":
    sys.exit(main())
