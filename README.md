# ShibaTerm

ShibaTerm is a macOS app that keeps your AI coding sessions in one window. It runs
Claude Code, Codex, GitHub Copilot CLI, OpenCode, pi, shibacode and plain shells in
real terminals, groups them by project, and tells you when one finishes or waits
for you.

It is written in [shiba](https://github.com/pafera/shibalang), a compiled systems
language. The window's contents are React and xterm.js.

## What it does

- Shows every session by project, with its state: active, waiting, ended or crashed.
- Finds sessions you ran in other terminals and resumes them with the tool's own flags.
- Sends a desktop notification when a session finishes or waits, with quiet hours.
- Splits panes, reorders tabs, and opens helper shells next to a session.
- Records each session's output, removes values that look like secrets, and searches
  all of it.
- Counts tokens and estimates cost by session, project and day, with budget warnings.
- Starts a session on a new branch in its own git worktree, or one prompt in up to
  eight sessions at once.
- Runs sessions on other machines over `ssh`.
- Lets an agent search its own history over [MCP](https://modelcontextprotocol.io).

The [user guide](docs/guide.md) describes each feature and the configuration.

## Platforms

macOS only. Releases are built for Apple Silicon.

## Install

Builds, when there are any, are on the
[releases page](https://github.com/pafera/shibaterm/releases). To build and install
it yourself, you need:

- `shibac` 0.2.2 or a later 0.2 version, from the
  [shibalang releases](https://github.com/pafera/shibalang/releases), on your `PATH`,
  with the LLVM version that its README names;
- Xcode Command Line Tools: `xcode-select --install`;
- OpenSSL 3: `brew install openssl@3`;
- Node.js 26 (see [`.nvmrc`](.nvmrc)).

```sh
git clone https://github.com/pafera/shibaterm
cd shibaterm
bash scripts/install-macos.sh
```

This builds the app and puts it in `/Applications/ShibaTerm.app`. It replaces a
copy that is already there.

## Quick start

1. Open ShibaTerm. Your past sessions appear in the sidebar.
2. Press `Cmd+N`, choose a folder and a tool, and start a session.
3. Press `Cmd+K` to jump to any tab, session, project or command.

## Build and test

```sh
npm --prefix gui ci && npm --prefix gui run build   # front end
(cd webview && shibac build --release)              # native window
shibac build --release                              # app, CLI and MCP server
target/shiba/release/shibaterm

shibac test
npm --prefix gui test
```

The app uses your real data folder. Set `SHIBATERM_DATA_DIR` and `HOME` to scratch
folders to try a build without touching it. `sh scripts/gate.sh` runs every check.

## Documentation

- [User guide](docs/guide.md): features, shortcuts, configuration, CLI, MCP, privacy
- [Architecture](docs/architecture.md): how the code is organized
- [Releasing](docs/releasing.md): packages, signing and notarization
- [Contributing](CONTRIBUTING.md)

## Licence

[GPL-3.0-or-later](LICENSE). [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) lists
the software that a build includes.
