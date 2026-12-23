#!/usr/bin/env python3
"""Layering: no lower-layer module imports a higher one.

Layers: base < redact < (config, registry) < db < (monitor, discovery,
gitctx, shell, logging) < (backup, mcp, cli) < pty < app < host.
config and registry share a layer because `Config` embeds `ToolSpec`.
`src/main.shiba` and `src/bin/*.shiba` are bin roots (top), `src/testing/`
is test infrastructure (top), and `*_tests.shiba` files are exempt.

Usage: scripts/layering.py [--verbose]
Exit: 0 ok, 1 on a violation.
"""
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SRC = os.path.join(ROOT, "src")

LAYERS = [
    {"base"},
    {"redact"},
    {"config", "registry"},
    {"db"},
    {"monitor", "discovery", "gitctx", "shell", "logging"},
    {"backup", "mcp", "cli"},
    {"pty"},
    {"app"},
    {"host"},
]
LAYER_OF = {name: i for i, layer in enumerate(LAYERS) for name in layer}
# Known top-level src/ names that are not layers (bin/testing roots, the
# main.shiba entry).
KNOWN_NON_LAYER_TOPS = {"bin", "testing", "main"}
TOP = len(LAYERS)  # bin roots and testing/

PKG_REF = re.compile(r"\bpkg::([a-z_][a-z0-9_]*)")


def own_layer(relpath):
    parts = relpath.split(os.sep)
    if parts[-1] == "main.shiba" or parts[0] in ("bin", "testing"):
        return TOP
    # Unknown top dirs/files sit at layer 0 (most restrictive): a fresh
    # src/<name>/ must never inherit TOP and thereby import host unchecked.
    return LAYER_OF.get(parts[0], 0)


def main():
    verbose = "--verbose" in sys.argv
    violations = []
    checked = 0
    for base, _dirs, files in os.walk(SRC):
        for name in sorted(files):
            if not name.endswith(".shiba") or name.endswith("_tests.shiba"):
                continue
            path = os.path.join(base, name)
            rel = os.path.relpath(path, SRC)
            mine = own_layer(rel)
            with open(path, encoding="utf-8", errors="replace") as f:
                for lineno, line in enumerate(f, 1):
                    if line.lstrip().startswith("//"):
                        continue
                    for m in PKG_REF.finditer(line):
                        checked += 1
                        theirs = LAYER_OF.get(m.group(1))
                        if theirs is None:
                            # Unknown first component: a typo or a new top-level
                            # dir would otherwise pass silently (incl. hiding a
                            # monitor<->discovery cycle behind a fresh name).
                            if m.group(1) in KNOWN_NON_LAYER_TOPS:
                                if mine != TOP:
                                    violations.append(
                                        f"{rel}:{lineno}: imports pkg::{m.group(1)} "
                                        f"(top-level name, layer {TOP} > own layer {mine})"
                                    )
                            else:
                                violations.append(
                                    f"{rel}:{lineno}: imports unknown pkg::{m.group(1)} "
                                    f"(not a known layer or top-level name)"
                                )
                        elif theirs > mine:
                            violations.append(
                                f"{rel}:{lineno}: imports pkg::{m.group(1)} "
                                f"(layer {theirs} > own layer {mine})"
                            )
    if violations:
        print("layering: lower layer imports a higher layer:")
        for v in violations:
            print(f"  {v}")
        return 1
    if verbose:
        print(f"layering: ok ({checked} pkg:: refs checked)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
