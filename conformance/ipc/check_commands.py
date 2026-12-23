#!/usr/bin/env python3
"""Check that every list of IPC commands in the tree agrees.

These four must be the same set, without duplicates:
  contract       conformance/ipc/commands.json (names and arguments)
  router         `CommandSpec { name: "..." }` in src/host/router.shiba
  frontend       `invoke('...')` literals in gui/src (no tests, no gui/src/host),
                 plus the contract rows marked `uncalled`
  commands_json  data/gui/commands.json (scripts/gen-gui-commands.mjs writes it)

These two must also be the same set:
  shim            `plugin:*` and `host:*` names used in gui/src/host
  server_plugins  the names that src/host/plugins.shiba handles

Usage: python3 conformance/ipc/check_commands.py    exit 1 on any difference
"""
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))

INVOKE_RE = re.compile(r"""invoke(?:<[^()]*>)?\(\s*['"]([a-z_][a-z0-9_]*)['"]""")
# transport.ts reports focus through `request(`, the method behind `invoke`.
SHIM_INVOKE_RE = re.compile(r"""(?:\binvoke(?:<[^()]*>)?|\brequest)\(\s*['"]((?:plugin|host):[A-Za-z0-9_|.-]+)['"]""")


def read(*parts):
    with open(os.path.join(ROOT, *parts), encoding="utf-8") as f:
        return f.read()


def source_files(*parts):
    """Every non-test .ts/.tsx file below a folder."""
    for folder, _dirs, files in os.walk(os.path.join(ROOT, *parts)):
        for name in files:
            if name.endswith((".ts", ".tsx")) and ".test." not in name:
                yield os.path.relpath(os.path.join(folder, name), ROOT)


def frontend_names():
    names = set()
    for path in source_files("gui", "src"):
        if not path.startswith("gui/src/host/"):
            names.update(INVOKE_RE.findall(read(path)))
    return names


def server_plugin_names():
    """The `"plugin:..."` and `"host:..."` literals in the `match cmd` block."""
    text = read("src", "host", "plugins.shiba")
    start = text.find("match cmd {")
    if start < 0:
        sys.exit("check_commands: no `match cmd {` in src/host/plugins.shiba")
    depth = 0
    for end in range(start, len(text)):
        depth += {"{": 1, "}": -1}.get(text[end], 0)
        if depth == 0 and text[end] == "}":
            break
    return re.findall(r'"((?:plugin|host):[^"]+)"', text[start:end])


def main():
    rows = json.loads(read("conformance", "ipc", "commands.json"))
    contract = [row["cmd"] for row in rows]
    uncalled = {row["cmd"] for row in rows if row.get("uncalled")}
    router = re.findall(r'CommandSpec\s*\{\s*name:\s*"([a-z_][a-z0-9_]*)"', read("src", "host", "router.shiba"))
    commands_json = [row["cmd"] for row in json.loads(read("data", "gui", "commands.json"))]
    frontend = frontend_names()
    shim = {name for path in source_files("gui", "src", "host") for name in SHIM_INVOKE_RE.findall(read(path))}
    plugins = set(server_plugin_names())

    problems = []
    for label, names in (("contract", contract), ("router", router), ("commands_json", commands_json)):
        twice = sorted({n for n in names if names.count(n) > 1})
        if twice:
            problems.append(f"{label} lists twice: {twice}")
    if uncalled & frontend:
        problems.append(f"marked uncalled, but invoked: {sorted(uncalled & frontend)}")
    pairs = [
        ("contract", contract, "router", router),
        ("contract", contract, "frontend", frontend | uncalled),
        ("contract", contract, "commands_json", commands_json),
        ("shim", shim, "server_plugins", plugins),
    ]
    for left_name, left, right_name, right in pairs:
        if set(left) - set(right):
            problems.append(f"in {left_name}, not in {right_name}: {sorted(set(left) - set(right))}")
        if set(right) - set(left):
            problems.append(f"in {right_name}, not in {left_name}: {sorted(set(right) - set(left))}")

    for problem in problems:
        print(f"check_commands: {problem}")
    if problems:
        return 1
    print(f"check_commands: ok ({len(contract)} commands, {len(plugins)} plugin and host calls)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
