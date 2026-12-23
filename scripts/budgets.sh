#!/bin/sh
# Binary sizes, --version/--help wall time (min-of-20) and RSS against the
# ceilings in budgets.toml.
# `--full` additionally checks PTY throughput (100 MiB through /bin/cat on a
# raw PTY, floor `pty_mib_per_s_min`).
#
# SHIBAC/SHIBAC_FLAGS are accepted (and unused): this script measures built
# binaries, it does not invoke the compiler.
set -eu
cd "$(dirname "$0")/.."
# tomllib needs python >= 3.11; Apple's python3 is 3.9.
for py in python3 /opt/homebrew/bin/python3 /usr/local/bin/python3; do
  if "$py" -c 'import tomllib' 2>/dev/null; then break; fi
done
"$py" - "$@" <<'PY'
import os, re, subprocess, sys, tempfile, time, tomllib

with open("budgets.toml", "rb") as f:
    ceilings = tomllib.load(f)["ceilings"]
version = None
with open("shiba.toml", encoding="utf-8") as f:
    for line in f:
        if line.startswith("version = "):
            version = line.split('"')[1]
            break
fail = 0

def note(msg):
    global fail
    print(f"budgets: {msg}")
    fail = 1

# Probe against a seeded empty data dir (with its transcripts subdir), so
# a healthy mcp's index-rebuild chatter on a fresh HOME cannot masquerade
# as a broken binary, and a missing sessions.db reads as "no db" rather
# than a Context::open failure.
probe_root = tempfile.mkdtemp(prefix="shibaterm-budgets-")

def probe_env():
    data_dir = tempfile.mkdtemp(prefix="data-", dir=probe_root)
    home_dir = tempfile.mkdtemp(prefix="home-", dir=probe_root)
    os.makedirs(os.path.join(data_dir, "transcripts"), exist_ok=True)
    return {**os.environ, "SHIBATERM_DATA_DIR": data_dir, "HOME": home_dir}

def wall_min_ms(path, args, n=20):
    # One fresh env per binary/probe (never shared across probes), reused
    # for the timed runs so min-of-20 is warm after the first run.
    env = probe_env()
    best = None
    for _ in range(n):
        t = time.perf_counter()
        r = subprocess.run([path] + args, capture_output=True, stdin=subprocess.DEVNULL, env=env)
        dt = (time.perf_counter() - t) * 1000
        if r.returncode != 0:
            note(f"{path} {' '.join(args) or 'EOF'} exited {r.returncode} during wall timing")
            break
        best = dt if best is None else min(best, dt)
    return best if best is not None else float("inf")

def rss_bytes(path, args):
    if sys.platform != "darwin" or not os.path.exists("/usr/bin/time"):
        return None
    # macOS /usr/bin/time -l prints "<bytes>  maximum resident set size".
    try:
        p = subprocess.run(["/usr/bin/time", "-l", path] + args,
                           capture_output=True, text=True, errors="replace", stdin=subprocess.DEVNULL, env=probe_env())
    except OSError:
        return None
    m = re.search(r"(\d+)\s+maximum resident set size", p.stderr)
    return int(m.group(1)) if m else None

for name in ("shibaterm", "shibaterm-cli", "shibaterm-mcp"):
    path = os.path.join("target/shiba/release", name)
    if not os.path.exists(path):
        note(f"missing {path} (build --release first)")
        continue
    size = os.path.getsize(path)
    print(f"budgets: {name} {size} bytes (ceiling {ceilings['binary_bytes']})")
    if size > ceilings["binary_bytes"]:
        note(f"{name} exceeds binary_bytes ceiling")
    # shibaterm-mcp has no --version: it serves stdin and exits 0 silently at
    # EOF. Probe that EOF
    # path for it; --version for the other two.
    probe_args = [] if name == "shibaterm-mcp" else ["--version"]
    probe_label = "EOF" if name == "shibaterm-mcp" else "--version"
    shown = "" if name == "shibaterm-mcp" else f"shibaterm {version}"
    probe = subprocess.run([path] + probe_args, capture_output=True, stdin=subprocess.DEVNULL, env=probe_env())
    got = probe.stdout.decode("utf-8", "replace").strip()
    err_text = probe.stderr.decode("utf-8", "replace").strip()
    # A nonzero exit is a broken binary (Context::open failure exits 1
    # with empty stdout, which for mcp (shown == "") must not pass as a
    # clean EOF serve). Stderr alone only fails the --version probes:
    # mcp legitimately rebuilds its conversation index on a fresh data
    # dir and says so on stderr before serving EOF cleanly.
    if probe.returncode != 0:
        note(f"{name} {probe_label} exited {probe.returncode} with stderr {err_text!r}, wanted clean exit 0")
        continue
    if err_text and name != "shibaterm-mcp":
        note(f"{name} {probe_label} wrote stderr {err_text!r}, wanted clean exit 0")
        continue
    if err_text:
        tolerated = len(err_text) <= 4096 and re.fullmatch(r"\[(?:transcript|conversation)\] index at .+ is unusable \(.*\); rebuilding( — .*)?", err_text, re.S) is not None
        if name == "shibaterm-mcp" and tolerated:
            print(f"budgets: {name} {probe_label} stderr (index rebuild noise, tolerated): {err_text!r}")
        elif name == "shibaterm-mcp":
            note(f"{name} {probe_label} wrote stderr {err_text!r}, wanted clean exit 0 (only bounded index-rebuild noise is tolerated)")
    if got != shown:
        note(f"{name} {probe_label} printed {got!r}, wanted {shown!r}")
        continue
    wall = wall_min_ms(path, probe_args)
    print(f"budgets: {name} {probe_label} min {wall:.2f}ms (ceiling {ceilings['version_wall_ms']}ms)")
    if wall > ceilings["version_wall_ms"]:
        note(f"{name} {probe_label} wall {wall:.2f}ms exceeds ceiling")
    rss = rss_bytes(path, probe_args)
    if rss is None:
        if sys.platform == "darwin":
            note(f"{name} RSS unavailable (no /usr/bin/time -l parse); ceiling unenforced")
        else:
            print(f"budgets: {name} RSS skipped on {sys.platform} (/usr/bin/time -l is macOS-only)")
    else:
        print(f"budgets: {name} {probe_label} RSS {rss} bytes (ceiling {ceilings['version_rss_bytes']})")
        if rss > ceilings["version_rss_bytes"]:
            note(f"{name} {probe_label} RSS exceeds ceiling")

cli = "target/shiba/release/shibaterm-cli"
if not os.path.exists(cli):
    note(f"missing {cli} (build --release first)")
else:
    wall = wall_min_ms(cli, ["--help"])
    print(f"budgets: shibaterm-cli --help min {wall:.2f}ms (ceiling {ceilings['help_wall_ms']}ms)")
    if wall > ceilings["help_wall_ms"]:
        note("shibaterm-cli --help wall exceeds ceiling")

if "--full" in sys.argv:
    import pty, select, tty
    master, slave = pty.openpty()
    tty.setraw(slave)
    proc = subprocess.Popen(["/bin/cat"], stdin=slave, stdout=slave,
                            stderr=subprocess.DEVNULL, close_fds=True)
    os.close(slave)
    os.set_blocking(master, False)
    total = 100 * 1024 * 1024
    chunk = b"x" * 65536
    written = read = 0
    t = time.perf_counter()
    while read < total:
        rl, wl, _ = select.select([master], [master] if written < total else [], [], 60)
        if wl and written < total:
            try:
                written += os.write(master, chunk[:min(len(chunk), total - written)])
            except BlockingIOError:
                pass
        if rl:
            try:
                data = os.read(master, 65536)
            except OSError:
                break
            if not data:
                break
            read += len(data)
    wall_s = time.perf_counter() - t
    proc.kill()
    proc.wait()
    os.close(master)
    mib_s = read / 1048576 / wall_s if wall_s else 0
    floor = ceilings.get("pty_mib_per_s_min", 9.0)
    print(f"budgets: pty {read} bytes in {wall_s:.2f}s = {mib_s:.2f} MiB/s (floor {floor})")
    if mib_s < floor:
        note("pty throughput below floor")

sys.exit(fail)
PY
