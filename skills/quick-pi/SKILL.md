---
name: quick-pi
description: What the Quick Pi BB plugin does, where its Pi chats live, and its limits. Use when a person asks about the π panel, Quick Pi (⌥⌘P), temporary or saved Pi chats, or the Quick Pi macOS launcher.
---

# Quick Pi

The plugin (id `quick-pi`) adds one nav panel, `Pi`, at `/plugins/quick-pi/pi`.
It also adds the command «Pi: быстрый вопрос (временный чат)», default ⌥⌘P and
rebindable in BB's keyboard settings, which toggles the Quick Pi overlay.
Pressing P twice quickly in BB, outside text fields, editors, terminals,
frames and dialogs, also opens it. It
has no CLI commands, agent tools or settings.

- Temporary chats (the default) run the `pi` CLI on the BB server machine
  without tools, session, extensions, MCP, skills or context files. They
  stream over `POST /api/v1/plugins/quick-pi/http/pi-incognito`. They are not
  saved to BB history or Pi session files, and a closed temporary chat cannot
  be recovered. The chosen model provider still handles each request under
  its own policy.
- Saved chats are BB threads on the `pi` provider in the personal workspace,
  spawned by this plugin with `visibility: "hidden"`. They appear in Pi
  history, not in BB's general thread list. Pi threads started elsewhere are
  not Pi history.
- Pi history also lists saved chats from the earlier `project-folders` plugin.
  Those stay visible in BB's general list as well; the plugin never changes
  existing threads.
- Models come from BB's Pi provider catalog. Requests use the person's own Pi
  sign-in and account.
- The macOS launcher under `macos/` is optional and installed by hand. The
  plugin never builds, installs or starts it.

Do not start a Pi chat for someone unless they ask: saved chats create BB
threads, and every message uses their model account.
