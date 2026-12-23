# IPC tests

The front end (`gui/`) calls the app over a WebSocket on a loopback port. These
two scripts check that both sides agree.

`commands.json` is the contract: one row per command, with its argument names. A
trailing `?` marks an optional argument, `raw_body` a command that takes bytes,
and `uncalled` a command that no front-end code calls.

## Static check

```sh
python3 conformance/ipc/check_commands.py
```

It compares the contract with the router table (`src/host/router.shiba`), the
`invoke('...')` calls in `gui/src`, and `data/gui/commands.json`. It also compares
the `plugin:*` and `host:*` calls of the shims in `gui/src/host` with
`src/host/plugins.shiba`.

When you add a command, add its handler, its row in `commands.json`, and run
`node scripts/gen-gui-commands.mjs`.

## Replay

```sh
shibac build --release
npm --prefix gui run build
python3 conformance/ipc/replay.py
```

It starts the release build without a window, with a scratch `HOME` and data
folder, and checks over the real connection: the start line and the launch token,
the page itself, refusal without a token, the WebSocket handshake, some commands
and their errors, terminal output on a binary channel, and a clean exit on
SIGTERM. It checks the shape of answers, not their values.

## Error shapes

A command that does not exist is refused with a plain string. Every other error is
an object `{"kind": ..., "details": ...}`. `POST /invoke/<cmd>` answers
`{"ok": value}` or `{"err": error}`.
