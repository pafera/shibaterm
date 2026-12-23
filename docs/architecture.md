# Architecture

ShibaTerm is two shiba packages and a web front end.

| Part | Folder | What it is |
|---|---|---|
| `shibaterm` | `src/main.shiba` | the app: sessions, database, monitoring, local server |
| `shibaterm-cli` | `src/bin/`, `src/cli/` | a command line reader of the same data |
| `shibaterm-mcp` | `src/bin/`, `src/mcp/` | an MCP server over the same data |
| `shibaterm-webview` | `webview/` | the native window and menu (WKWebView) |
| front end | `gui/` | React, xterm.js, zustand |

The window is a separate package because WebKit would otherwise be linked into the
CLI and the MCP server.

## How a window reaches the app

1. `shibaterm` binds an HTTP server to a free port on `127.0.0.1` and writes a random
   launch token to a file in the data folder that only the user can read.
2. It starts `shibaterm-webview` with the page address and the token file. The two
   exchange JSON lines for menus, dialogs, and window events.
3. The page connects a WebSocket at `/ipc`. Two calls with raw bytes can also use
   `POST /invoke/<command>`.

Both endpoints check the token, the `Host` header and the `Origin` header
(`src/host/server.shiba`). A refusal is an empty 403. The page itself is public to
local programs and holds no data.

The front end imports `@tauri-apps/*` packages for their API. A build replaces them
with the shims in `gui/src/host/`, which speak to this server. The dev server
(`npm --prefix gui run dev`) keeps the packages and answers from fixtures.

`src/host/router.shiba` has one row for each command, and `src/host/commands/` has the
handlers. `conformance/ipc/commands.json` is the contract between the two sides.

## Layers

A module may import only from its own layer or a lower one. From low to high:

1. `base`: types, paths, limits, errors
2. `redact`: removal of secret-looking values
3. `config`, `registry`: `config.toml`, prices, budgets; the known AI tools and how to
   start and resume them
4. `db`: the SQLite schema, migrations and queries
5. `monitor`, `discovery`, `gitctx`, `shell`, `logging`: reading each tool's session
   files, transcripts, git state, the login shell's `PATH`
6. `backup`, `mcp`, `cli`
7. `pty`: terminals, output capture, routing to windows
8. `app`: shared state, notifications, background tasks, shutdown
9. `host`: the server, the commands, the window process

`scripts/layering.py` checks this. Test files are exempt.

## Threads

There is no async runtime. Each terminal has a reader, a writer and a watchdog
thread. Each request runs on its own thread, except those whose order matters, such
as keystrokes, which share one. Each background task in `src/app/tasks/` has its own
thread:

- `monitor` runs the poll that finds each session's state, usage and exit;
- `discovery` imports sessions that ran elsewhere;
- `conversation_index` indexes the tools' logs for search;
- `mcp_inbox` applies the requests that the MCP server filed;
- `renderer_watchdog` reloads a window that stops answering.

A panic in one pass is caught, and the task goes on. Release builds use
`panic = "abort"`, so there a panic ends the app.

## Session state

A tool that writes a session log has a reader in `src/monitor/state/`. The state then
comes from that log. For other tools and remote sessions the app watches the screen:
output that stays the same for some time means the session waits.

Terminal output goes to two places. `src/pty/capture.shiba` gets every byte, for the
transcript and the state check. The window gets chunks with flow control: when it
falls behind, it drops the backlog and repaints from the captured screen.

## Data

The data folder is `~/Library/Application Support/shibaterm`, or
`SHIBATERM_DATA_DIR`. `sessions.db` is SQLite in WAL mode. Migrations are a list in
`src/db/schema.shiba`, and `PRAGMA user_version` is the number that have run. The CLI
and the MCP server open the database only when its schema version matches theirs, and
they never migrate it.

Transcripts are gzip files, one for each session. Secret-looking values are removed
before a transcript is written.

## Security decisions

- **Terminal text is never markup.** A program in a terminal can set titles and print
  anything. That text reaches the page only as JSX text, which React escapes. A lint
  rule and `gui/src/lib/htmlSinks.test.ts` refuse `innerHTML` and its relatives.
- **Imported paths are resolved first.** A backup names project folders. The import
  resolves symlinks in the longest part of a path that exists, and refuses `/`, folders
  above the home folder and private ones such as `~/.ssh`, also through a link.
- **The database file cannot be swapped.** Connections that open an existing database
  remember its device and inode, and refuse a file that has taken its place.
- **The page may contact few hosts.** The content security policy allows only this
  server and the price page.
- **The MCP server only files requests.** The app applies them, and asks before it
  gives a session a prompt.

## Tests

- `shibac test`: unit tests, next to each module as `*_tests.shiba`
- `npm --prefix gui test`: front-end unit tests
- `conformance/`: the CLI, the MCP server and the IPC server as programs
- `e2e/`: the front end in Chromium

`npm --prefix gui run build` with `SHIBATERM_SOAK=1` adds a probe that samples the
memory and WebGL limits of the window and logs them. Do not ship such a build.
