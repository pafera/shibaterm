# ShibaTerm __VERSION__

ShibaTerm keeps your AI coding sessions in one window. It runs Claude Code, Codex,
GitHub Copilot CLI, OpenCode, pi, shibacode and shells in real terminals, groups them by
project, and tells you when one finishes or waits for you.

Source code and user guide: https://github.com/pafera/shibaterm

This build is for macOS on Apple Silicon.

## Install

1. Check the download, as described below.
2. Open `ShibaTerm-__VERSION__-aarch64-apple-darwin.dmg` and drag **ShibaTerm** into
   `/Applications`.
3. Open the app.

If the build is not notarized, macOS blocks the first launch. Right-click
`ShibaTerm.app` in Finder, choose **Open**, and confirm. If that does not work, and the
check below passed, remove the quarantine flag from the DMG and copy the app again:

```sh
xattr -d com.apple.quarantine ~/Downloads/ShibaTerm-__VERSION__-aarch64-apple-darwin.dmg
```

Do not use `xattr -dr` on an installed app. It removes the flag from every program
inside, including ones that you did not check.

## Check the download

Install [minisign](https://jedisct1.github.io/minisign/), then run this in the unzipped
folder:

```sh
minisign -Vm SHA256SUMS -p shibaterm-release.pub   # who made the list
shasum -a 256 -c SHA256SUMS                        # whether the files match it
```

Both must pass. The key in this folder proves nothing alone, because someone who
changes the DMG can also change the key. Compare it once with
`release/shibaterm-release.pub` in the repository:

```
__PUBKEY__
```

To check that the installed app was not changed after it was built:

```sh
codesign --verify --deep --strict --verbose=2 /Applications/ShibaTerm.app
```

If a check fails, delete the file.

## First launch

ShibaTerm reads the session files of your AI tools and lists past sessions in the
sidebar. macOS asks whether the app may send notifications.

Settings and data are in `~/Library/Application Support/shibaterm`.

## Problems

- **A tool is not found.** Put it on the `PATH` of your login shell and restart the app.
- **No notifications.** Open System Settings → Notifications → ShibaTerm.
- **Something else.** Report it at https://github.com/pafera/shibaterm/issues. Remove
  private data from logs and screenshots first.

## Licence

GPL-3.0-or-later. The source code is at the address above.
