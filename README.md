# Quick Pi for BB

A BB plugin that puts the Pi coding-agent CLI one click or one shortcut away:

- a **π** destination in BB's own left sidebar rail, with Pi chat history beside it;
- **temporary** chats that are not saved to BB history or Pi session files (the chosen provider still handles requests under its own policy);
- **saved** chats that are kept in Pi history;
- a **Quick Pi** overlay (⌥⌘P, rebindable) over any BB screen;
- an optional **macOS launcher** that opens the same Quick Pi card from any app.

The interface is in Russian.

## What you get

**π in the sidebar.** The plugin adds one nav panel, `Pi`. BB's bundled Rail (or
Top list) draws it with the plugin's π icon (`assets/icon.svg`). Nothing is
replaced: the plugin does not override BB's navigation or thread list. New
navigation destinations are visible by default, so π shows right after
installation. If you have customised the rail and hidden π, show it again
with **Customize navigation**.

**Temporary chats.** These are the default. A temporary chat runs the Pi CLI in
RPC mode on the BB server machine, with `--no-session --no-tools
--no-extensions --no-mcp --no-skills --no-context-files --no-prompt-templates`.
The reply streams back over one plugin HTTP route
(`POST /api/v1/plugins/quick-pi/http/pi-incognito`). No BB thread, Pi
session file or plugin storage is created; the transcript lives only in the
open page. The chosen model provider still handles each request under its own
policy. Images (PNG, JPEG, GIF, WebP; up to 4 MB each, 4 per message, 8 per
chat) are sent only to models that declare image input. If Pi starts a
different model than the one you picked, nothing is sent.

**Saved chats.** Choose **Сохранять** before sending, and the chat becomes an
ordinary BB thread on BB's `pi` provider, in your personal workspace. Any file
can be attached. Saved chats are created with `visibility: "hidden"`, so they
appear in Pi history and stay out of BB's general thread list and @-mentions.
History lists active and archived chats and has search, and an archived chat
can be restored.

**Model groups.** The model picker reads BB's live Pi model catalog and groups
it into ChatGPT (`openai/…`, `openai-codex/…`) and Claude (`anthropic/…`), each
with that model's reasoning levels.

**Quick Pi.** ⌥⌘P opens the quick-question overlay; the same shortcut closes it.
It is a BB command, «Pi: быстрый вопрос (временный чат)», so you can rebind it in
BB's keyboard settings. Inside BB, pressing P twice quickly (within 320 ms,
no modifiers) also opens it, but not while focus is in a text field, editor,
terminal, frame or dialog. From Quick Pi you can switch to saving, or continue
an unsent question in the Pi pane.

**Optional macOS launcher.** See [macos/README.md](macos/README.md). It is never
built, installed or started by the plugin. Its ⌥⌘P needs no permission. It can
also open Quick Pi with a double tap of the right ⌘ key from any app; that switch
is off until you turn it on in its `π` menu, and needs macOS Input Monitoring
(sometimes a relaunch of the launcher after you allow it).

## Requirements

- BB 0.50.1 or later (plugin SDK 0.6.157 or later).
- BB's **Pi provider** (`provider-pi`, bundled with BB) enabled. Saved chats and
  the model list use it.
- The **Pi CLI** (`pi`) installed on the machine that runs the BB server. The
  plugin looks on `PATH` and in `~/.local/bin`. Sign in to your model accounts
  in Pi yourself; the plugin never sees, stores or asks for credentials. Each
  request uses your own Pi authentication and is billed to your own
  subscription or API account, as Pi is configured.

## Install

Clone with your own GitHub access, then install the checkout. BB builds it on
install:

```sh
git clone https://github.com/SergeiMisoian/bb-plugin-quick-pi.git
cd bb-plugin-quick-pi
npm ci
bb plugin install .
```

BB can also install straight from Git. This works only when the BB server's
`git` can reach the repository (public, or with GitHub credentials available
to it):

```sh
bb plugin install git:https://github.com/SergeiMisoian/bb-plugin-quick-pi.git@main
```

BB shows the resolved source and asks before installing. A Git install runs
`npm install --omit=dev --omit=optional --ignore-scripts` against the committed
`package-lock.json`, then builds.

The plugin id is `quick-pi`. The panel opens at `/plugins/quick-pi/pi`. The
quick-only page is at `/plugins/quick-pi/pi/quick`.

### If another plugin also provides Pi

If you already run a custom plugin that has its own Pi panel and Quick Pi
command, both register ⌥⌘P by default. Keep one of them, or rebind one command
in BB's keyboard settings.

## Known limitation: older saved chats

Pi history also lists saved Pi chats that the earlier Project Folders plugin
created (origin plugin `project-folders`). Those older chats were created
visible, so they still appear in BB's general thread list too. This plugin
never changes the visibility or any other property of existing threads. Pi
threads you start elsewhere in BB, or that other plugins start, are not Pi
history and stay in BB's own list.

## Develop

```sh
npm install          # npm 11 recommended for regenerating the lockfile
npm run typecheck
npm test
bb plugin build
```

`dependencies` holds only what the build bundles (`react-markdown`,
`@radix-ui/react-slot`, `zod`). React, Radix Popover, `clsx`,
`class-variance-authority`, `tailwind-merge` and the SDK are provided by BB at
runtime, so they are dev-only type dependencies. A Git install runs `npm
install --omit=dev --omit=optional --ignore-scripts` and then builds.

Layout:

| Path | Purpose |
| --- | --- |
| `app.tsx` | Registers the π icon, the `pi` nav panel and its history sidebar, the Quick Pi command and overlay. |
| `server.ts`, `server/pi-incognito.ts` | The temporary-chat route that runs the Pi CLI without tools or session. |
| `app/pi/` | Pi UI: chats, history, model picker, Quick Pi, temporary chat state. |
| `shared/` | Plugin id and limits shared by app and server. |
| `vendor/` | Small UI pieces copied from BB (see `UPSTREAM.md`). |
| `macos/` | Optional native launcher. |

## License

MIT. See [LICENSE](LICENSE) and [UPSTREAM.md](UPSTREAM.md).
