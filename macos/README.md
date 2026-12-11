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
- Optionally, and off by default, a double tap of the **right** ⌘ key does the
  same as ⌥⌘P. This one needs Input Monitoring; see
  [Double right ⌘](#double-right--optional) below.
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
- The launcher prepares one empty `WKWebView` on a non-persistent data store in
  advance. Closing or canceling an opening destroys that view before the next
  empty one is prepared. A closed temporary chat's draft, files, and transcript
  never carry over.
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
- While preparing the page, the launcher keeps its window transparent and
  click-through without taking focus. The window appears with the question
  field focused when you open a ready card. If you open it while it is still
  loading, the launcher waits for the card to be ready. ⌥⌘P again while loading
  cancels; switching apps meanwhile drops the opening instead of stealing focus.
  If BB does not answer within a few seconds, a small status card offers
  «Повторить» and «Закрыть». An older plugin page without the ready signal is
  shown after that wait once it has loaded.
- Menu bar item `π` with «Открыть Quick Pi», the «Открывать двойным правым ⌘»
  switch and «Выйти».

The launcher has no «Открыть в Pi»: temporary chats exist only in one page's
memory and are never transferred between processes. To continue a quick chat in
the Pi pane, use ⌥⌘P inside BB.

## Double right ⌘ (optional)

Tap the right ⌘ key twice quickly (up to 0.3 s per press and between taps)
to toggle the Quick Pi window from any app, including BB. It fires on the
second release. Another double tap closes the window or cancels a pending
opening. BB's own shortcuts remain available.

It does not count when the left ⌘ is used, when any other modifier is held
(⇧, ⌃, ⌥, fn, left ⌘), when a key is pressed during or between the taps (so
⌘ chords such as ⌘C never trigger it), when a press is held too long or the
taps are too far apart, or when you click, scroll, switch apps, or the Mac
sleeps in between. Caps Lock being on does not matter.

**Turn it on.** Click `π` → «Открывать двойным правым ⌘». Quick Pi asks
macOS for **Input Monitoring** from this menu. macOS shows its prompt or
adds Quick Pi to System Settings → Privacy & Security → Input Monitoring.
Allow Quick Pi there. If the switch then still shows «Нет доступа
«Мониторинг ввода»», quit Quick Pi from the `π` menu and open it again: macOS
often applies this permission only to a newly started process. «Разрешить
«Мониторинг ввода»…» asks again and opens that settings page. While access is
missing, ⌥⌘P keeps working as before.

Rebuilding changes the ad-hoc signature, so macOS may treat the new build as a
different app: after reinstalling, allow it again (remove the old Quick Pi entry
from the Input Monitoring list first if one is left).

**Turn it off.** Click the same item again; the listener is removed at once.
`defaults delete local.bb.quick-pi QuickPiRightCommandDoubleTap` also resets it
to off. You can withdraw the permission in System Settings at any time.

What it does and does not do:

- A passive, listen-only CoreGraphics session event tap
  (`CGEvent.tapCreate(... options: .listenOnly)`) on the main run loop. Events
  pass through unchanged: nothing is blocked, changed or injected, and no
  Accessibility permission is used.
- Nothing listens, and macOS is not asked, until you turn the switch on. At
  launch with the switch on it only checks whether access is already granted
  (`CGPreflightListenEventAccess`), never prompts; it also re-checks when you
  switch apps or open the `π` menu, so a newly granted permission is picked up.
- It reads the key code only of modifier-key changes, and keeps only whether the
  right ⌘ is down and when it changed. Any other key press, including
  autorepeat, only cancels a tap in progress; which key it was and any text are
  never read. Clicks and scrolls likewise only cancel. Nothing is recorded or
  logged.
- With Secure Input on (password fields, some terminals), macOS hides key
  events from such listeners; the double tap may then not fire, and ⌥⌘P is the
  fallback. It does not try to work around Secure Input.

Unit check for the detector (needs no permission, creates no event tap):

```sh
sh macos/test.sh
```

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
