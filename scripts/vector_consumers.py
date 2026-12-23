#!/usr/bin/env python3
"""Every `tests/vectors/<family>.json` is read by a test in `src/`.

A vector file that nothing reads checks nothing.

Exit: 0 ok, 1 on a vector file that no source names.
"""
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VECTORS = os.path.join(ROOT, "tests", "vectors")
SRC = os.path.join(ROOT, "src")


def src_text():
    parts = []
    for base, _dirs, files in os.walk(SRC):
        for name in files:
            if name.endswith(".shiba"):
                with open(os.path.join(base, name), encoding="utf-8") as f:
                    parts.append(f.read())
    return "\n".join(parts)


def main():
    text = src_text()
    names = sorted(n for n in os.listdir(VECTORS) if n.endswith(".json"))
    missing = [n for n in names if n not in text]
    for name in missing:
        print(f"vector_consumers: nothing in src/ reads tests/vectors/{name}")
    if missing or not names:
        return 1
    print(f"vector_consumers: ok ({len(names)} files)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
