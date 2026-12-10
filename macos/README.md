# Quick Pi launcher (optional, macOS)

This is optional. Installing the plugin never builds, installs or starts it;
you do each step below by hand.

BB's own shortcut works inside the BB window: the rebindable command
**«Pi: быстрый вопрос (временный чат)»**, default ⌥⌘P, opens Quick Pi over any
BB screen. BB has no supported system-wide shortcut or URL scheme, so this
small helper app adds one for use from any other app.

## What it does

- Registers ⌥⌘P with Carbon `RegisterEventHotKey`. No Accessibility or Input
  Monitoring permission, no synthetic key events.
- ⌥⌘P toggles: the next press closes an open (or still loading) Quick Pi
  window, even when another app is in front.
- While BB is the frontmost app and this window is closed, it releases ⌥⌘P, so
  BB's in-app command (which also toggles) handles it there and can continue
  the chat in the Pi pane. While this window is open it keeps ⌥⌘P everywhere.
- Opens `http://127.0.0.1:38886/plugins/quick-pi/pi/quick/standalone`
  in a floating panel: the Quick Pi chat covering BB's shell, so no sidebar or
  history shows. It starts temporary; switching to saving before sending
  creates a saved chat. Esc (when the page doesn't use
  it), ⌘W, the close button or ⌥⌘P again hides it and focus returns to the
  previous app.
- Every opening creates a new `WKWebView` on a non-persistent data store, and
  hiding destroys it. A closed temporary chat cannot come back, and the
  launcher writes no web data to disk.
- Only the BB loopback origin loads in the panel; other links open in the
  default browser.
- The window is borderless and transparent: it shows the same card as BB's
  Quick Pi overlay at its top and, while the model picker is open, the whole
  menu right below the model button; everything else shows the app beneath.
  It opens compact around the question bar and grows with the conversation up
  to 85% of the screen height, keeping its top edge in place; with the menu
  open it is exactly tall enough for the menu, then shrinks back. The page asks
  through a `quickPi` WebKit message, accepted only from the current web view's
  main frame on the BB origin. Resizing the window by hand stops this until the
  next opening. Drag the strip at the card's top edge to move the window.
- Opening a saved chat from it turns the window into an ordinary opaque window
  with a title bar.
- Opening never shows BB loading: the new page loads in a hidden, click-through
  window (a document-start style on the Quick Pi path also hides BB's page), and
  the window appears, takes focus and focuses the question field only when the
  page reports its card is ready for this opening. ⌥⌘P again while loading
  cancels; switching apps meanwhile drops the opening instead of stealing focus.
  If BB does not answer within a few seconds, a small status card offers
  «Повторить» and «Закрыть». An older plugin page without the ready signal is
  shown after that wait once it has loaded.
- Menu bar item `π` with «Открыть Quick Pi» and «Выйти».

The launcher has no «Открыть в Pi»: temporary chats exist only in one page's
memory and are never transferred between processes. To continue a quick chat in
the Pi pane, use ⌥⌘P inside BB.

## Build (no install)

```sh
./macos/build.sh        # → macos/build/Quick Pi.app (ad-hoc signed)
```

## Install and start at login (manual)

```sh
cp -R "macos/build/Quick Pi.app" ~/Applications/
open ~/Applications/Quick\ Pi.app
```

Add it under System Settings → General → Login Items to start it at login.

A non-default BB port (loopback only; anything else is ignored):

```sh
defaults write local.bb.quick-pi QuickPiURL http://127.0.0.1:<port>
```

If the Quick Pi page is served by another plugin id, for example an older
install that bundled Quick Pi, point the launcher at it:

```sh
defaults write local.bb.quick-pi QuickPiPluginID <plugin-id>
```

To remove it: quit it from the `π` menu, delete `~/Applications/Quick Pi.app`,
and run `defaults delete local.bb.quick-pi`.
