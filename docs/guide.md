# User guide

[Start a session](#start-a-session) · [Sidebar and tabs](#sidebar-and-tabs) ·
[Shortcuts](#shortcuts) · [Several agents at once](#several-agents-at-once) ·
[Notifications](#notifications) · [Cost and budgets](#cost-and-budgets) ·
[Settings](#settings) · [Command line](#command-line) · [MCP server](#mcp-server) ·
[Files and privacy](#files-and-privacy) · [Questions](#questions)

## Start a session

Press `Cmd+N`. Choose:

- **Project**: a folder. ShibaTerm remembers it.
- **Tool**: Claude Code, Codex, GitHub Copilot CLI, OpenCode, pi, shibacode, a plain
  shell, or one of [your own](#your-own-tools). The tool must be on the `PATH` of your
  login shell.
- **Auto-accept**: passes the tool's flag that skips approvals. Only Claude Code, Codex
  and Copilot have one.

The tool starts in a new tab. To resume a past session, select it in the sidebar and
press `Enter`.

## Sidebar and tabs

The sidebar groups sessions by project. In it:

| Key     | Action                                    |
| ------- | ----------------------------------------- |
| `Enter` | Resume the selected session               |
| `t`     | Open a shell in the selected project      |
| `c`     | Choose a color for the selected project   |
| `/`     | Filter by name; `tag:name` filters by tag |
| `Esc`   | Clear the filter                          |

The panel of a project sets its terminal theme and whether its sessions are recorded.
The panel of a session shows its git changes, tokens, tags and prompt queue.

Tabs keep running when they are hidden. Drag a tab to move it; the order is kept
across restarts. Select text to copy it. `Shift+Enter` or `Ctrl+J` inserts a new line
without sending the prompt. You can paste an image, or drop a file on a pane to type
its path.

## Shortcuts

<!-- BEGIN AUTO-GENERATED SHORTCUTS -->

| Key               | Action                   | Description                                                             |
| ----------------- | ------------------------ | ----------------------------------------------------------------------- |
| `Cmd+K`           | Command palette          | Jump to any tab, session, project, or command                           |
| `Cmd+N`           | New session              | Open the New Session picker to start an AI tool                         |
| `Cmd+T`           | New shell tab            | Open a shell immediately, skipping the New Session picker               |
| `Cmd+W`           | Close tab                | Close the focused tab                                                   |
| `Cmd+Alt+T`       | Reopen closed tab        | Bring back the last session tab you closed, resuming it if it ended     |
| `Cmd+Shift+]`     | Next tab                 | Move to the next tab in the strip, wrapping at the end                  |
| `Cmd+Shift+[`     | Previous tab             | Move to the previous tab in the strip, wrapping at the start            |
| `Cmd+F`           | Find in terminal         | Search the focused tab's scrollback                                     |
| `Cmd+Shift+F`     | Search history           | Search every session ever recorded, not just this one                   |
| `Cmd+D`           | Split right              | Show another tab beside this one                                        |
| `Cmd+Shift+D`     | Split down               | Show another tab below this one                                         |
| `Cmd+]`           | Next pane                | Move the keyboard to the next pane in the split                         |
| `Cmd+[`           | Previous pane            | Move the keyboard to the previous pane in the split                     |
| `Cmd+Alt+U`       | Unsplit                  | Collapse the split back to the focused pane                             |
| `Cmd+Alt+Z`       | Zoom pane                | Fill the terminal area with the focused pane, without losing the split  |
| `Cmd+Shift+B`     | Broadcast input          | Type into every pane of the split at once                               |
| `Cmd+Shift+J`     | Next waiting session     | Jump to the session waiting longest for input; press again for the next |
| `Cmd+↑`           | Tab overview             | Show every open tab as a live grid                                      |
| `Cmd+Shift+M`     | Mission Control          | Show the cross-project session dashboard                                |
| `Cmd+Shift+G`     | Digest                   | Show what happened across projects over a time window                   |
| `Cmd+Shift+T`     | Trends                   | Open the digest's charts directly                                       |
| `Cmd+B`           | Toggle sidebar           | Collapse the sidebar to reclaim the width, or bring it back             |
| `Cmd+Equal`       | Bigger terminal text     | Increase the terminal font size                                         |
| `Cmd+Minus`       | Smaller terminal text    | Decrease the terminal font size                                         |
| `Cmd+0`           | Reset terminal text size | Restore the default terminal font size                                  |
| `Cmd+1` … `Cmd+9` | Switch to tab N          | Jump straight to the Nth tab in the strip, up to 9.                     |
| `Cmd+,`           | Open Settings            | Native menu accelerator.                                                |
| `Cmd+Shift+N`     | New window               | Open a second ShibaTerm window with its own tabs.                       |

<!-- END AUTO-GENERATED SHORTCUTS -->

You can change the shortcuts in Settings → Shortcuts.

## Several agents at once

**Worktrees.** Tick "Start on a new branch, in its own worktree" in the New Session
dialog. ShibaTerm creates `<repo>/.worktrees/<branch>` and starts the session there, so
two agents do not edit the same files.

**Fan out.** `Cmd+K` → "Fan Out" starts one prompt in up to eight sessions, each in its
own worktree. The prompt is typed but not sent, so you decide when each one starts.
Mission Control (`Cmd+Shift+M`) then shows the results side by side.

**Fork.** "Fork session" in the panel of a Claude Code session starts a second session
with the same history. Other tools do not support this.

**Prompt queue.** Type the next prompts in the panel of a session. ShibaTerm sends one
each time the agent finishes a turn. This works with tools that report their own state:
Claude Code, Codex, OpenCode, Copilot, pi and shibacode. The queue is lost when the app
closes.

**Remote sessions.** Enter a host in the **Remote** field: `me@build-box` or an alias
from `~/.ssh/config`. The tool then runs over `ssh`. Remote sessions have no git panel,
no worktrees and no prompt queue, and their state comes from the screen. To save a host:

```toml
[[remote_hosts]]
nickname = "build box"
host = "me@build-box"
default_cwd = "/home/me/code"
```

**Idle sessions.** A waiting agent still uses memory. Settings → Idle sessions can end
a session that nobody used for 30 minutes, 2 hours or 8 hours while ShibaTerm is in the
background. **Resume** continues the conversation. This is off by default, and shells
are never ended. For another time, set `[dormancy] end_idle_sessions_after_mins`.

## Notifications

ShibaTerm notifies you when a session finishes or waits for you. A click opens the
session. When the app is in front, a banner appears inside it instead.

```toml
[notifications]
enabled = true
notify_on_finish = true
notify_on_waiting = true
idle_threshold_secs = 10    # no output for this long can mean "waiting"
waiting_dwell_secs = 5      # how long it must wait before you are told
cooldown_secs = 60          # shortest time between two notifications of a session
notify_on_stuck = false     # tell you when a working session shows no progress
stuck_after_mins = 10
quiet_hours_start = "22:00" # both are optional
quiet_hours_end = "08:00"
```

Claude Code can report its state directly. Install its hooks from Settings →
Integrations.

## Cost and budgets

ShibaTerm reads token counts from each tool's own files and multiplies them by a price
table. The cost is an estimate, not a bill. A model without a price shows tokens but no
cost. Settings → Pricing lists such models and takes their rates. It can also read
Anthropic's public price page when you ask it to.

`Cmd+Shift+G` opens the digest: sessions, commits, files, tokens and cost by project
for a week, a month or a quarter, with an export to Markdown.

Budgets are off until you set one, in Settings → **Budgets** or in the file:

```toml
[budgets]
session_usd = 15.0
session_tokens = 5000000
daily_usd = 50.0
monthly_usd = 200.0         # for each project
rate_alerts = true          # on by default: a session suddenly spends much faster

[budgets.projects]
"~/code/side-project" = 25.0
```

A budget warns at 80% and at 100%. It never stops a session. On a flat-fee plan, choose
"Flat fee" in Settings → Billing and use `session_tokens`.

## Settings

`Cmd+,` opens Settings. Everything is stored in
`~/Library/Application Support/shibaterm/config.toml`.

### Appearance

There are 9 prebuilt **app themes**, each with a light version, and 16 terminal themes,
8 dark and 8 light. For the app theme, pick from 9 prebuilt themes or change single
colors. Each project can have its own terminal theme and sidebar color.

"Screen reader mode" gives each terminal a hidden live region with its recent output.
It is off by default because it slows down rendering.

### Terminal permissions

```toml
[terminal_permissions]
osc52_clipboard = "ask"     # a program in the terminal writes your clipboard

[appearance]
scrollback_lines = 10000

[terminals]
max_live = 64               # terminals that can be open at the same time
```

### Your own tools

```toml
[[ai_tools]]
id = "mytool"
display_name = "My tool"
exe = "mytool"
resume_args = ["--resume"]  # leave out if it cannot resume
auto_accept_flag = "--yes"  # leave out if it has none
```

### Backup

Settings → Backup exports settings, projects and sessions to one JSON file.
**Merge** adds the content of a file to what you have. **Replace** deletes what you have
first. "Redact home paths and secrets" makes a file that is safer to share but cannot be restored
fully. There is no sync between machines.

## Command line

The app contains a command line tool. To put it on your `PATH`:

```sh
ln -s /Applications/ShibaTerm.app/Contents/MacOS/shibaterm-cli ~/.local/bin/shibaterm
```

```sh
shibaterm ls --project api --since 3d   # recent sessions
shibaterm ls --failed --json
shibaterm resume 3286                   # print the command that resumes a session
shibaterm transcript 3286 --tail        # its last 64 KB of output
shibaterm search "wal_checkpoint"       # sessions whose output has this text
shibaterm touched src/main.rs           # sessions that read or edited a file
shibaterm cost --since 30d              # spend by project
shibaterm doctor                        # check the installation
```

`shibaterm help` lists every option. The commands read data and never start or stop a
session. `doctor --perms` repairs file permissions. If the database has another schema
version, the tool asks you to open the app instead of changing it.

## MCP server

`shibaterm-mcp` lets an agent read this history over
[MCP](https://modelcontextprotocol.io). For Claude Code:

```sh
claude mcp add shibaterm -- /Applications/ShibaTerm.app/Contents/MacOS/shibaterm-mcp
```

| Tool                 | Use                                              |
| -------------------- | ------------------------------------------------ |
| `search_history`     | Find sessions whose output has a text            |
| `list_sessions`      | List recent sessions                             |
| `sessions_touching`  | Find sessions that edited a file                 |
| `session_transcript` | Read the output of a session                     |
| `spend_since`        | Spend by project over some days                  |
| `tag_session`        | Add a tag to a session                           |
| `queue_prompt`       | Ask to send a prompt to a running session        |

- Recorded output can contain text that tries to instruct an agent. The server redacts
  it and marks it as untrusted. That helps, but it is not a security boundary.
- `queue_prompt` sends nothing until you confirm it in a dialog that shows the session
  and the exact text.
- Set `SHIBATERM_MCP_READ_ONLY=1` to remove the two tools that write.
- The server speaks revision `2024-11-05` over stdio, without batches.

## Files and privacy

| Data        | Place                                                 |
| ----------- | ----------------------------------------------------- |
| Settings    | `~/Library/Application Support/shibaterm/config.toml` |
| Database    | `~/Library/Application Support/shibaterm/sessions.db` |
| Transcripts | `~/Library/Application Support/shibaterm/transcripts` |
| Logs        | `~/Library/Logs/ShibaTerm`                            |

Deleting the settings and the database resets the app.

### About transcripts

ShibaTerm records the terminal output of each session in a compressed file that only
you can read. Before it writes the output, it replaces text that looks like an API key,
token or password with `[redacted]`. It cannot recognize every secret. A backup of your
home folder includes these files. Read a transcript before you share it.

```toml
[transcripts]
enabled = true
max_bytes = 1048576   # for each session; the oldest output is dropped first
# retain_days = 90    # delete older transcripts at launch; the default keeps all

[redaction]
patterns = ["corp-[0-9a-f]{32}"]   # your own secret formats, as regular expressions
```

You can turn recording off in Settings → Privacy, or for one project in its panel.
Settings → Storage deletes old transcripts.

### Network

ShibaTerm has no telemetry. It makes two kinds of request of its own:

- a once-a-day version check. You can turn it off in Settings → Privacy, and it does
  not run in a build without an update address;
- a request for the price page, when you ask for it.

The AI tools make their own requests.

The app's window talks to a server on `127.0.0.1`, which needs a random token. See
[architecture](architecture.md).

## Questions

**Does ShibaTerm see sessions that I run in other terminals?**
It does not watch them live, but it **does find sessions you ran elsewhere**. At launch
it reads the session files of each tool, for example `~/.claude/projects`. To turn this
off:

```toml
[session_discovery]
enabled = false
```

**What happens if I close ShibaTerm with sessions running?**
Their processes end. At the next launch the sessions appear as **Ended** in the sidebar,
and you can resume them.

**Why does no notification appear?**
Check Settings → Notifications, the quiet hours, and macOS System Settings →
Notifications → ShibaTerm.

**Why does it not find my tool?**
ShibaTerm takes `PATH` from your login shell when it starts. Put the tool on that path
and restart the app.
