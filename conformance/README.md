# Conformance tests

Black-box tests of the built programs.

- `run.py` runs `shibaterm-cli` and `shibaterm-mcp` and compares stdout, stderr
  and the exit code with recorded output. The scenarios are in
  `{cli,mcp}/scenarios.json`, the recorded output in `{cli,mcp}/goldens.json`.
- `ipc/` tests the connection between the front end and the app. See
  [ipc/README.md](ipc/README.md).

```sh
shibac build --release
python3 conformance/run.py            # compare
python3 conformance/run.py --record   # write new goldens after a wanted change
```

Review the diff of `goldens.json` before you commit it.

Each scenario runs in a new scratch folder with its own `HOME` and
`SHIBATERM_DATA_DIR`. A `seeded` scenario gets a copy of `tests/data/db` and
`tests/data/transcripts`; an `empty` one gets no database. Do not point a program
at `tests/data` itself: the MCP server writes to its data folder.

Output that changes from run to run is replaced before the comparison: scratch
paths by `<DATA>` and `<HOME>`, ages by `<AGE>`, and `since` times by `<TS>`.
