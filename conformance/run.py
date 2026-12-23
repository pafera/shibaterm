#!/usr/bin/env python3
"""Golden tests of `shibaterm-cli` and `shibaterm-mcp`.

Scenarios live in conformance/{cli,mcp}/scenarios.json. Each one runs against
a fresh copy of the fixture data dir (tests/data/db + transcripts) or an empty
one, with HOME/TZ/LANG/SHELL/PATH pinned.

  python3 conformance/run.py            # compare the release build with the goldens
  python3 conformance/run.py --record   # write the goldens from the release build

Output is normalised before it is stored or compared: scratch paths ->
<DATA>/<HOME>, "age_secs" and table age cells -> <AGE>, `since` timestamps ->
<TS>. Any difference exits 1.
"""
import argparse
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BIN_DIR = os.path.join(ROOT, "target/shiba/release")
TIMEOUT = 10


def normalise(text, data_dir, home_dir):
    text = text.replace(data_dir, "<DATA>").replace(home_dir, "<HOME>")
    text = re.sub(r'"age_secs": \d+', '"age_secs": <AGE>', text)
    text = re.sub(r"(?<=\s)\d+d(?=\s*$)", "<AGE>d", text, flags=re.M)
    text = re.sub(r"since \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC", "since <TS> UTC", text)
    text = re.sub(r'"since": "[^"]*"', '"since": "<TS>"', text)
    return text


def setup_data(tmp, seeded):
    data = os.path.join(tmp, "data")
    home = os.path.join(tmp, "home")
    os.makedirs(data)
    os.makedirs(home)
    if seeded:
        shutil.copy(os.path.join(ROOT, "tests/data/db/sessions.db"), data)
        for suffix in ("-wal", "-shm"):
            sidecar = os.path.join(ROOT, "tests/data/db", f"sessions.db{suffix}")
            if os.path.exists(sidecar):
                shutil.copy(sidecar, os.path.join(data, f"sessions.db{suffix}"))
        tdir = os.path.join(data, "transcripts")
        os.makedirs(tdir)
        for name in ("1.txt.gz", "2.txt.gz", "3.txt.gz", "index.db"):
            shutil.copy(os.path.join(ROOT, "tests/data/transcripts", name), tdir)
    return data, home


# Write-tool scenarios whose effect is only visible in the database:
# golden stdout alone cannot tell a filed intent from a dropped one.
# Rows are (kind, session_id, payload) — id and created_at excluded
# (the timestamp is wall-clock; the id is just row order already covered).
STATE_SCENARIOS = {
    ("mcp", "tag-session"): [["tag", 2, "probe-tag"]],
    ("mcp", "queue-prompt"): [["prompt", 1, "next step"]],
}


def mailbox_rows(data):
    """`mcp_requests` rows as (kind, session_id, payload) lists, or None."""
    db_path = os.path.join(data, "sessions.db")
    if not os.path.exists(db_path):
        return None
    conn = sqlite3.connect(db_path)
    try:
        rows = conn.execute(
            "SELECT kind, session_id, payload FROM mcp_requests ORDER BY id"
        ).fetchall()
    except sqlite3.Error:
        return None
    finally:
        conn.close()
    return [list(r) for r in rows]


def run_one(binary, args, stdin_text, seeded, capture_state=False):
    with tempfile.TemporaryDirectory(prefix="shibaterm-conf-") as tmp:
        data, home = setup_data(tmp, seeded)
        env = {
            "HOME": home,
            "TZ": "UTC",
            "LANG": "C",
            "SHELL": "/bin/zsh",
            "PATH": "/usr/bin:/bin",
            "TERM": "dumb",
            "SHIBATERM_DATA_DIR": data,
        }
        p = subprocess.run(
            [binary] + args,
            input=stdin_text.encode(),
            capture_output=True,
            env=env,
            timeout=TIMEOUT,
        )
        state = mailbox_rows(data) if capture_state else None
        return (
            p.returncode,
            normalise(p.stdout.decode("utf-8", "replace"), data, home),
            normalise(p.stderr.decode("utf-8", "replace"), data, home),
            state,
        )


def load_scenarios(kind):
    path = os.path.join(ROOT, "conformance", kind, "scenarios.json")
    with open(path) as f:
        return json.load(f)["scenarios"]


def golden_path(kind):
    return os.path.join(ROOT, "conformance", kind, "goldens.json")


def record(kind, binary):
    out = []
    for sc in load_scenarios(kind):
        code, stdout, stderr, state = run_one(
            binary, sc.get("argv", []), sc.get("stdin", ""), sc.get("data", "seeded") == "seeded",
            capture_state=(kind, sc["name"]) in STATE_SCENARIOS,
        )
        entry = {"name": sc["name"], "data": sc.get("data", "seeded"), "exit": code,
                 "stdout": stdout, "stderr": stderr}
        if "argv" in sc:
            entry["argv"] = sc["argv"]
        if "stdin" in sc:
            entry["stdin"] = sc["stdin"]
        if (kind, sc["name"]) in STATE_SCENARIOS:
            if state is None:
                sys.exit(f"conformance: {kind}/{sc['name']} state unavailable (mcp_requests unreadable); refusing to record a poisoned golden")
            entry["state"] = state
        out.append(entry)
        print(f"record {kind}/{sc['name']}: exit {code}")
    doc = {"kind": kind, "scenarios": out}
    with open(golden_path(kind), "w") as f:
        json.dump(doc, f, indent=2, ensure_ascii=False)
        f.write("\n")
    return out


def check(kind, binary):
    with open(golden_path(kind)) as f:
        goldens = json.load(f)["scenarios"]
    status = {}
    for g in goldens:
        code, stdout, stderr, state = run_one(
            binary, g.get("argv", []), g.get("stdin", ""), g.get("data", "seeded") == "seeded",
            capture_state=(kind, g["name"]) in STATE_SCENARIOS,
        )
        state_ok = (kind, g["name"]) not in STATE_SCENARIOS or state == g.get("state")
        if (kind, g["name"]) in STATE_SCENARIOS and state is None:
            # mailbox_rows returns None for a missing/unreadable db; that
            # must read as a state mismatch, never silently equal a
            # golden whose recorded state is also None.
            state_ok = False
        if (code, stdout, stderr) == (g["exit"], g["stdout"], g["stderr"]) and state_ok:
            status[g["name"]] = "PASS"
        else:
            status[g["name"]] = "DIFF"
            print(f"DIFF {kind}/{g['name']}: exit {code} (golden {g['exit']})")
            if stdout != g["stdout"]:
                print(f"  stdout got: {stdout[:200]!r}")
                print(f"  stdout want:{g['stdout'][:200]!r}")
            if stderr != g["stderr"]:
                print(f"  stderr got: {stderr[:200]!r}")
                print(f"  stderr want:{g['stderr'][:200]!r}")
            if not state_ok:
                if state is None and (kind, g["name"]) in STATE_SCENARIOS:
                    print("  state unavailable: mcp_requests could not be read (missing/unreadable db)")
                print(f"  state got: {state!r}")
                print(f"  state want:{g.get('state')!r}")
    return status


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--record", action="store_true")
    ap.add_argument("--cli", default=os.path.join(BIN_DIR, "shibaterm-cli"))
    ap.add_argument("--mcp", default=os.path.join(BIN_DIR, "shibaterm-mcp"))
    a = ap.parse_args()

    actual = {}
    for kind, binary in (("cli", a.cli), ("mcp", a.mcp)):
        if not os.path.exists(binary):
            sys.exit(f"conformance: no binary at {binary}; run `shibac build --release`")
        if a.record:
            record(kind, binary)
            continue
        for name, st in check(kind, binary).items():
            actual[f"{kind}/{name}"] = st
            print(f"{kind}/{name} {st}")
    if a.record:
        return 0

    failed = [k for k, v in actual.items() if v == "DIFF"]
    if failed:
        print(f"conformance: {len(failed)} diff(s)")
        return 1
    print(f"conformance: ok ({len(actual)} scenarios)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
