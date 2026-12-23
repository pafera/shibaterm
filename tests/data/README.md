# Test data

All data here is synthetic. Tests copy these files to a scratch folder before they
use them, because the app writes to its data folder.

- `shared/`: byte copies of `gui/shared/*.json`. Change both together.
- `redact_corpus.txt`: lines with fake secrets for the redaction tests.
- `monitor-fixtures/`: recorded terminal output of two AI tools.
- `home/`: a fake home folder with one session file per supported tool, for a
  project at `/oracle/work`.
- `db/`: one SQLite database per schema version. `sessions-v<N>.db` is the state
  after the first N migrations, with `PRAGMA user_version = N`. `sessions.db` has
  the current schema, one project (`oracleproj`) and three sessions.
- `transcripts/`: the stored output of those three sessions, and the search index.

`tests/vectors/*.json` hold input and expected output pairs for pure functions.
`scripts/vector_consumers.py` fails when no test reads a file.
