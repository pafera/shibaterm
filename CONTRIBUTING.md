# Contributing

Report bugs and suggest changes in the
[issues](https://github.com/pafera/shibaterm/issues). For a bug, say what you did,
what you expected and what happened, and add the output of `shibaterm-cli doctor`.
Do not attach your `sessions.db`, transcripts or logs without reading them first:
they can hold private text.

## Before you send a change

1. Set up the tools listed in the [README](README.md#install).
2. Read the [architecture page](docs/architecture.md).
3. Add a test. Tests for `src/x/y.shiba` are in `src/x/y_tests.shiba`, and tests for
   `gui/src/x.tsx` are in `gui/src/x.test.tsx`.
4. Run `sh scripts/gate.sh`. It needs Chromium for the browser tests:
   `gui/node_modules/.bin/playwright install chromium`.

`git config core.hooksPath scripts/hooks` runs the fast part of the gate before each
commit.

## Rules

- A test never uses the real home folder. Set `HOME` and `SHIBATERM_DATA_DIR` to a
  scratch folder.
- Numeric limits are constants in `src/base/limits.shiba`.
- A module does not import from a higher layer. `scripts/layering.py` checks this.
- A new command between the front end and the app needs a row in
  [`conformance/ipc/commands.json`](conformance/ipc/README.md).
- A change of the database schema is a new migration at the end of the list in
  `src/db/schema.shiba`. Do not edit an old one.
- Test data is synthetic: no real names, paths, tokens or session logs.
- Comments are short and describe the code as it is.

Contributions are accepted under the licence of the project, GPL-3.0-or-later.
