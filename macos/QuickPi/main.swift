// Quick Pi launcher: ⌥⌘P from any app opens BB's Quick Pi page
// (`/plugins/quick-pi/pi/quick`) in a floating panel.
//
// - Carbon RegisterEventHotKey: no Accessibility permission, no key injection.
// - While BB itself is frontmost the hotkey is released, so BB's own rebindable
//   "Pi: быстрый вопрос" command handles ⌥⌘P and can hand the chat to the Pi pane.
// - The launcher preloads one unused WKWebView on a non-persistent data store.
//   Closing destroys the used view before preparing a new one. A temporary
//   chat's page, browser history, and form state are never reused.
// - Only the configured BB origin loads in the panel; other links open in the
//   default browser.
// - Quick mode: a borderless, transparent window. The page draws the same card
//   as BB's overlay at its top and, while the model picker is open, the menu
//   below it; the rest is see-through. The page asks for the height it needs
//   ("quickPi" script message {type: "size", height}), reports the strip at the
//   card's top that moves the window ({type: "grip", ...}), and closes it
//   ({type: "close"}). Opening a saved chat ({type: "page"}) turns the window
//   into an ordinary opaque, titled one. Messages are accepted only from the
//   main frame of the current web view on the BB origin. A manual resize stops
//   fitting for that opening.
// - Opening: the new web view loads behind a document-start style that hides
//   BB's page, in a window that is on screen but click-through and empty. It is
//   revealed, activated and focused only when the page sends {type: "ready"}
//   with this opening's token, i.e. once the question card is drawn. A second
//   ⌥⌘P while loading cancels; if the person switched apps meanwhile, the
//   opening is dropped instead of taking focus. If BB does not answer, a small
//   native status card offers «Повторить» and «Закрыть».
// - Optional, off by default: a double tap of the right ⌘ key toggles the
//   window too (RightCommandListener). It is turned on only from the menu bar,
//   needs Input Monitoring and opens the native window from any app.

import Carbon.HIToolbox
import Cocoa
import WebKit

let bbBundleIdentifier = "dev.bb.desktop"
/// The BB plugin id that serves the page, `quick-pi` for bb-plugin-quick-pi.
/// `defaults write local.bb.quick-pi QuickPiPluginID <id>` points the launcher
/// at another install of the same page; only a plain plugin id is accepted.
let defaultPluginID = "quick-pi"

func validatedPluginID(_ text: String?) -> String? {
    guard let text, text.count <= 64,
          text.range(of: "^[a-z0-9]+(-[a-z0-9]+)*$", options: .regularExpression) != nil
    else { return nil }
    return text
}

func configuredPluginID() -> String {
    if let custom = UserDefaults.standard.string(forKey: "QuickPiPluginID") {
        if let id = validatedPluginID(custom) { return id }
        NSLog("Quick Pi: ignoring QuickPiPluginID, it is not a BB plugin id")
    }
    return defaultPluginID
}

let pluginID = configuredPluginID()
let quickPath = "/plugins/\(pluginID)/pi/quick/standalone"

let defaultQuickURL = URL(string: "http://127.0.0.1:38886" + quickPath)!

/// Only a direct loopback BB origin is accepted; the path is always the Quick Pi page.
func validatedQuickURL(_ text: String?) -> URL? {
    guard let text, var parts = URLComponents(string: text.trimmingCharacters(in: .whitespaces)),
          parts.scheme == "http" || parts.scheme == "https",
          let host = parts.host, ["127.0.0.1", "localhost", "::1"].contains(host),
          parts.user == nil, parts.password == nil
    else { return nil }
    parts.path = quickPath
    parts.query = nil
    parts.fragment = nil
    return parts.url
}

func configuredQuickURL() -> URL {
    // defaults write local.bb.quick-pi QuickPiURL http://127.0.0.1:<port>
    if let custom = UserDefaults.standard.string(forKey: "QuickPiURL") {
        if let url = validatedQuickURL(custom) { return url }
        NSLog("Quick Pi: ignoring QuickPiURL, only a loopback http(s) BB origin is allowed")
    }
    return defaultQuickURL
}

func fourCharCode(_ text: String) -> OSType {
    text.utf8.prefix(4).reduce(0) { ($0 << 8) | OSType($1) }
}

final class QuickPanel: NSPanel {
    var onCancel: (() -> Void)?
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }
    // Escape that the page did not handle (menus inside the page keep theirs).
    override func cancelOperation(_ sender: Any?) { onCancel?() }
}

/// WKUserContentController retains its handlers; this keeps the controller out of that cycle.
final class WeakScriptHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(controller, didReceive: message)
    }
}

/// Card (ask bar) plus its transparent inset, before the page reports its exact height.
let compactContentHeight: CGFloat = 150
let minimumContentHeight: CGFloat = 96
let quickWidth: CGFloat = 680
let pageContentHeight: CGFloat = 540
/// Matches the page's card inset (QUICK_WINDOW_INSET).
let cardInset: CGFloat = 16
let statusHeight: CGFloat = 92
/// How long a page may take to draw its card before the status card shows.
let readyTimeout: TimeInterval = 5
let launchGateID = "quick-pi-gate"

/// Native card shown when BB does not answer: one line of status, retry and close.
final class QuickStatusView: NSVisualEffectView {
    private let title = NSTextField(labelWithString: "")
    private let detail = NSTextField(labelWithString: "")
    let retryButton = NSButton(title: "Повторить", target: nil, action: nil)
    private let closeButton = NSButton(title: "Закрыть", target: nil, action: nil)
    private let onRetry: () -> Void
    private let onClose: () -> Void

    init(onRetry: @escaping () -> Void, onClose: @escaping () -> Void) {
        self.onRetry = onRetry
        self.onClose = onClose
        super.init(frame: .zero)
        material = .popover
        blendingMode = .behindWindow
        state = .active
        wantsLayer = true
        layer?.cornerRadius = 16
        layer?.masksToBounds = true
        layer?.borderWidth = 1
        layer?.borderColor = NSColor.separatorColor.cgColor
        title.font = .systemFont(ofSize: 13, weight: .semibold)
        detail.font = .systemFont(ofSize: 12)
        detail.textColor = .secondaryLabelColor
        retryButton.target = self
        retryButton.action = #selector(retry)
        retryButton.keyEquivalent = "\r"
        closeButton.target = self
        closeButton.action = #selector(close)
        let text = NSStackView(views: [title, detail])
        text.orientation = .vertical
        text.alignment = .leading
        text.spacing = 2
        let row = NSStackView(views: [text, NSView(), closeButton, retryButton])
        row.orientation = .horizontal
        row.spacing = 8
        row.translatesAutoresizingMaskIntoConstraints = false
        addSubview(row)
        NSLayoutConstraint.activate([
            row.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 18),
            row.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -14),
            row.centerYAnchor.constraint(equalTo: centerYAnchor),
        ])
        show(connecting: false)
    }

    required init?(coder: NSCoder) { nil }

    func show(connecting: Bool) {
        title.stringValue = connecting ? "Подключаюсь к BB…" : "BB не отвечает"
        detail.stringValue = connecting ? "Quick Pi откроется, как только BB ответит." : "Открой BB и попробуй снова."
        retryButton.isEnabled = !connecting
    }

    @objc private func retry() { onRetry() }
    @objc private func close() { onClose() }
}

/// `defaults` key of the opt-in double right ⌘ switch; absent means off.
let rightCommandDefaultsKey = "QuickPiRightCommandDoubleTap"
/// System Settings → Privacy & Security → Input Monitoring.
let inputMonitoringSettingsURL = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent")!

final class QuickPiController: NSObject, NSApplicationDelegate, NSWindowDelegate, NSMenuDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private let quickURL = configuredQuickURL()
    private var panel: QuickPanel!
    private var webView: WKWebView?
    private var statusItem: NSStatusItem!
    private var hotKey: EventHotKeyRef?
    private var handler: EventHandlerRef?
    private var previousApp: NSRunningApplication?
    /// Set when the user resizes the window by hand; fitting stops until the next opening.
    private var userSized = false
    /// Saved-chat page: opaque and titled, no fitting.
    private var pageMode = false
    /// The card's drag strip, in the web view's CSS pixels (top-left origin).
    private var gripRect: CGRect?
    private var mouseMonitor: Any?

    private enum Phase { case idle, loading, shown, status }
    private var phase: Phase = .idle
    /// Identifies one opening; the page echoes it in its ready message.
    private var launchToken = ""
    private var readyTimer: Timer?
    private var cardReady = false
    private var pageLoaded = false
    private var sawSize = false
    /// Latest height the page asked for; applied on reveal if a status card was in the way.
    private var requestedHeight: CGFloat?
    private let container = NSView()
    private var statusView: QuickStatusView?

    private var rightCommand: RightCommandListener!
    private var rightCommandItem: NSMenuItem!
    private var rightCommandNoteItem: NSMenuItem!
    private var rightCommandSetupItem: NSMenuItem!

    func applicationDidFinishLaunching(_ notification: Notification) {
        migrateDoubleTapPreference()
        buildMenu()
        buildPanel()
        rightCommand = RightCommandListener { [weak self] in self?.toggle() }
        buildStatusItem()
        installDragMonitor()
        installHotKeyHandler()
        updateHotKey(for: NSWorkspace.shared.frontmostApplication)
        let center = NSWorkspace.shared.notificationCenter
        center.addObserver(
            self, selector: #selector(appActivated(_:)),
            name: NSWorkspace.didActivateApplicationNotification, object: nil
        )
        for name in [NSWorkspace.willSleepNotification, NSWorkspace.didWakeNotification,
                     NSWorkspace.sessionDidResignActiveNotification] {
            center.addObserver(self, selector: #selector(resetRightCommandSequence(_:)), name: name, object: nil)
        }
        // Opted in earlier: start only if macOS already granted access. Never asks here.
        if rightCommandEnabled { rightCommand.startIfPermitted() }
        updateRightCommandMenu()
        preload()
    }

    func applicationWillTerminate(_ notification: Notification) {
        destroyWebView()
        if let mouseMonitor { NSEvent.removeMonitor(mouseMonitor) }
        rightCommand?.stop()
        unregisterHotKey()
        if let handler { RemoveEventHandler(handler) }
    }

    // MARK: Hotkey

    private func installHotKeyHandler() {
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        let context = Unmanaged.passUnretained(self).toOpaque()
        InstallEventHandler(GetApplicationEventTarget(), { _, _, context in
            guard let context else { return noErr }
            let controller = Unmanaged<QuickPiController>.fromOpaque(context).takeUnretainedValue()
            DispatchQueue.main.async { controller.toggle() }
            return noErr
        }, 1, &spec, context, &handler)
    }

    private func registerHotKey() {
        guard hotKey == nil else { return }
        let id = EventHotKeyID(signature: fourCharCode("QkPi"), id: 1)
        let status = RegisterEventHotKey(UInt32(kVK_ANSI_P), UInt32(cmdKey | optionKey), id, GetApplicationEventTarget(), 0, &hotKey)
        if status != noErr {
            hotKey = nil
            NSLog("Quick Pi: ⌥⌘P is taken by another app (status %d)", status)
        }
    }

    private func unregisterHotKey() {
        if let hotKey { UnregisterEventHotKey(hotKey) }
        hotKey = nil
    }

    /// While this window is open or loading, ⌥⌘P is ours everywhere, so the next
    /// press closes it even over BB. Otherwise BB frontmost → let BB's own
    /// (rebindable) command take ⌥⌘P; anywhere else → ours.
    private func updateHotKey(for app: NSRunningApplication?) {
        if phase != .idle || app?.bundleIdentifier != bbBundleIdentifier { registerHotKey() } else { unregisterHotKey() }
    }

    private func refreshHotKey() {
        updateHotKey(for: NSWorkspace.shared.frontmostApplication)
    }

    @objc private func appActivated(_ notification: Notification) {
        updateHotKey(for: notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)
        rightCommand?.resetSequence()
        // Access granted in System Settings meanwhile: pick it up without a prompt.
        refreshRightCommand()
    }

    // MARK: Double right ⌘ (opt-in)

    private func migrateDoubleTapPreference() {
        let defaults = UserDefaults.standard
        let previousKey = "QuickPiRightOptionDoubleTap"
        guard let previouslyEnabled = defaults.object(forKey: previousKey) else { return }
        if defaults.object(forKey: rightCommandDefaultsKey) == nil {
            defaults.set(previouslyEnabled, forKey: rightCommandDefaultsKey)
        }
        defaults.removeObject(forKey: previousKey)
    }

    private var rightCommandEnabled: Bool {
        get { UserDefaults.standard.bool(forKey: rightCommandDefaultsKey) }
        set { UserDefaults.standard.set(newValue, forKey: rightCommandDefaultsKey) }
    }

    @objc private func resetRightCommandSequence(_ notification: Notification) {
        rightCommand?.resetSequence()
    }

    private func refreshRightCommand() {
        if rightCommandEnabled { rightCommand.startIfPermitted() }
        updateRightCommandMenu()
    }

    /// Menu switch. Turning it on is the only place that may ask macOS for access.
    @objc private func toggleRightCommand() {
        if rightCommandEnabled {
            rightCommandEnabled = false
            rightCommand.stop()
        } else {
            rightCommandEnabled = true
            rightCommand.requestAndStart()
        }
        updateRightCommandMenu()
    }

    /// Shown while the switch is on but access is missing: ask again and open the
    /// Input Monitoring list so the person can allow Quick Pi there.
    @objc private func setUpRightCommand() {
        guard rightCommandEnabled else { return }
        if !rightCommand.requestAndStart() { NSWorkspace.shared.open(inputMonitoringSettingsURL) }
        updateRightCommandMenu()
    }

    private func updateRightCommandMenu() {
        guard let rightCommandItem else { return }
        let enabled = rightCommandEnabled
        let missing = enabled && rightCommand.status != .active
        rightCommandItem.state = enabled ? .on : .off
        rightCommandNoteItem.isHidden = !missing
        rightCommandSetupItem.isHidden = !missing
        statusItem.button?.toolTip = enabled && !missing ? "Quick Pi (⌥⌘P, двойной правый ⌘)" : "Quick Pi (⌥⌘P)"
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        refreshRightCommand()
    }

    // MARK: Panel

    private func buildPanel() {
        panel = QuickPanel(
            contentRect: NSRect(x: 0, y: 0, width: quickWidth, height: compactContentHeight),
            styleMask: [.borderless, .resizable],
            backing: .buffered, defer: false
        )
        panel.title = "Quick Pi"
        panel.titleVisibility = .hidden
        panel.level = .floating
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.contentMinSize = NSSize(width: 360, height: minimumContentHeight)
        applyQuickChrome()
        panel.delegate = self
        panel.onCancel = { [weak self] in self?.hide() }
        container.autoresizingMask = [.width, .height]
        panel.contentView = container
    }

    /// Quick mode: no frame, no background, no window shadow (the card draws its own),
    /// so only the card and an open menu are visible over the app below.
    private func applyQuickChrome() {
        pageMode = false
        panel.styleMask = [.borderless, .resizable]
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        setWebBackground(visible: false)
    }

    /// Saved-chat page: an ordinary window again, with a title bar for moving and closing.
    private func applyPageChrome() {
        guard !pageMode else { return }
        pageMode = true
        gripRect = nil
        let top = panel.frame.maxY
        panel.styleMask = [.titled, .closable, .resizable]
        panel.titleVisibility = .hidden
        panel.isOpaque = true
        panel.backgroundColor = .windowBackgroundColor
        panel.hasShadow = true
        setWebBackground(visible: true)
        var frame = panel.frameRect(forContentRect: NSRect(x: 0, y: 0, width: quickWidth, height: pageContentHeight))
        frame.origin = NSPoint(x: panel.frame.minX, y: top - frame.height)
        if let visible = (panel.screen ?? NSScreen.main)?.visibleFrame, frame.minY < visible.minY { frame.origin.y = visible.minY }
        panel.setFrame(frame, display: true, animate: false)
    }

    private func setWebBackground(visible: Bool) {
        guard let view = webView else { return }
        view.setValue(visible, forKey: "drawsBackground")
        if #available(macOS 12.0, *) { view.underPageBackgroundColor = visible ? .windowBackgroundColor : .clear }
    }

    /// A borderless window has no title bar to drag: a click on the card's grip moves it.
    private func installDragMonitor() {
        mouseMonitor = NSEvent.addLocalMonitorForEvents(matching: .leftMouseDown) { [weak self] event in
            guard let self, event.window === self.panel, !self.pageMode, let grip = self.gripRect, let view = self.webView else { return event }
            let point = view.convert(event.locationInWindow, from: nil)
            let y = view.isFlipped ? point.y : view.bounds.height - point.y
            guard grip.contains(CGPoint(x: point.x, y: y)) else { return event }
            self.panel.performDrag(with: event)
            return nil
        }
    }

    /// A new web view per opening, on a store that never touches disk. From
    /// document start it hides BB's page (only Quick Pi's own nodes may draw) and
    /// carries this opening's token for the ready message.
    private func makeWebView(token: String) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController.add(WeakScriptHandler(self), name: "quickPi")
        // Only the Quick Pi page itself: a saved chat reloaded in this view must render normally.
        let gate = """
        if (location.pathname === "\(quickPath)") (function () {
          window.__quickPiLaunch = "\(token)";
          var style = document.createElement("style");
          style.id = "\(launchGateID)";
          style.textContent = 'html,body{background:transparent!important}body{visibility:hidden!important}body>[data-bb-plugin="\(pluginID)"]{visibility:visible!important}';
          (document.head || document.documentElement).appendChild(style);
        })();
        """
        configuration.userContentController.addUserScript(WKUserScript(source: gate, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = self
        view.uiDelegate = self
        view.allowsBackForwardNavigationGestures = false
        // Transparent until the page draws its card.
        view.setValue(false, forKey: "drawsBackground")
        if #available(macOS 12.0, *) { view.underPageBackgroundColor = .clear }
        return view
    }

    private func toggle() {
        switch phase {
        case .idle: show()
        // A second ⌥⌘P before the card appeared cancels the opening.
        case .loading: hide()
        // Visible Quick Pi closes on the next press, focused or not; focus only
        // returns to the earlier app if Quick Pi had it.
        case .shown, .status: if panel.isVisible { hide() } else { bringToFront() }
        }
    }

    private func show() {
        guard phase == .idle else { return }
        let front = NSWorkspace.shared.frontmostApplication
        previousApp = front?.processIdentifier != ProcessInfo.processInfo.processIdentifier ? front : nil
        applyQuickChrome()
        panel.setContentSize(NSSize(width: quickWidth, height: compactContentHeight))
        let screen = NSScreen.screens.first { NSMouseInRect(NSEvent.mouseLocation, $0.frame, false) } ?? NSScreen.main
        if let visible = screen?.visibleFrame {
            let size = panel.frame.size
            panel.setFrameOrigin(NSPoint(x: visible.midX - size.width / 2, y: visible.maxY - size.height - visible.height * 0.18))
        }
        phase = .loading
        // ⌥⌘P now closes the launcher even when BB was the previous app.
        refreshHotKey()
        guard webView != nil else {
            loadFreshPage()
            return
        }
        panel.orderFrontRegardless()
        if cardReady { reveal() }
    }

    /// Prepare an untouched question page while idle. A failed preload is
    /// discarded silently. The next explicit opening can try again.
    private func preload() {
        guard phase == .idle, webView == nil else { return }
        applyQuickChrome()
        panel.setContentSize(NSSize(width: quickWidth, height: compactContentHeight))
        loadFreshPage()
    }

    /// A loading window is mapped so WebKit runs frames. The panel remains
    /// click-through and transparent until the user asks to see a ready card.
    private func loadFreshPage() {
        launchToken = UUID().uuidString
        cardReady = false
        pageLoaded = false
        sawSize = false
        requestedHeight = nil
        userSized = false
        gripRect = nil
        let view = makeWebView(token: launchToken)
        view.frame = container.bounds
        view.autoresizingMask = [.width, .height]
        container.addSubview(view, positioned: .below, relativeTo: statusView)
        webView = view
        if statusView == nil {
            // On screen so WebKit renders and runs frames, but fully hidden and
            // click-through until the card is ready (whatever the page paints first).
            panel.alphaValue = 0
            panel.ignoresMouseEvents = true
            panel.orderFrontRegardless()
        }
        view.load(URLRequest(url: quickURL, cachePolicy: .reloadIgnoringLocalCacheData))
        let token = launchToken
        readyTimer = Timer.scheduledTimer(withTimeInterval: readyTimeout, repeats: false) { [weak self] _ in
            self?.launchTimedOut(token: token)
        }
    }

    private func launchTimedOut(token: String) {
        guard token == launchToken, !cardReady, phase == .idle || phase == .loading else { return }
        // A Quick Pi page from before the ready message: it loaded and sized itself.
        if pageLoaded && sawSize {
            finishLoadingCard()
        } else if let webView {
            loadFailed(webView)
        }
    }

    private func finishLoadingCard() {
        readyTimer?.invalidate()
        readyTimer = nil
        cardReady = true
        if phase == .idle {
            panel.orderOut(nil)
        } else {
            reveal()
        }
    }

    /// The person may have moved to another app while BB was slow: then drop
    /// the opening rather than pull focus to it.
    private func callerStillFront() -> Bool {
        guard let previous = previousApp else { return true }
        let front = NSWorkspace.shared.frontmostApplication?.processIdentifier
        return front == previous.processIdentifier || front == ProcessInfo.processInfo.processIdentifier
    }

    private func reveal() {
        guard callerStillFront() else { return hide() }
        phase = .shown
        removeStatus()
        if let requestedHeight { fitContent(height: requestedHeight) }
        panel.alphaValue = 1
        panel.ignoresMouseEvents = false
        bringToFront()
    }

    private func bringToFront() {
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
        if let statusView, phase == .status || statusView.superview != nil {
            panel.makeFirstResponder(statusView.retryButton)
        } else {
            focusWebViewIfNeeded()
        }
    }

    private func showStatus() {
        destroyWebView()
        guard phase == .status || callerStillFront() else { return hide() }
        phase = .status
        let status = statusView ?? QuickStatusView(
            onRetry: { [weak self] in self?.retryLaunch() },
            onClose: { [weak self] in self?.hide() }
        )
        status.show(connecting: false)
        if status.superview == nil {
            status.autoresizingMask = [.width, .minYMargin]
            container.addSubview(status)
        }
        statusView = status
        if !userSized {
            panel.setContentSize(NSSize(width: panel.contentRect(forFrameRect: panel.frame).width, height: statusHeight + cardInset * 2))
        }
        let bounds = container.bounds
        status.frame = NSRect(x: cardInset, y: bounds.height - cardInset - statusHeight, width: bounds.width - cardInset * 2, height: statusHeight)
        panel.alphaValue = 1
        panel.ignoresMouseEvents = false
        bringToFront()
    }

    private func retryLaunch() {
        statusView?.show(connecting: true)
        phase = .loading
        loadFreshPage()
    }

    private func removeStatus() {
        statusView?.removeFromSuperview()
        statusView = nil
    }

    private func destroyWebView() {
        readyTimer?.invalidate()
        readyTimer = nil
        launchToken = ""
        cardReady = false
        guard let view = webView else { return }
        webView = nil
        view.navigationDelegate = nil
        view.uiDelegate = nil
        view.configuration.userContentController.removeScriptMessageHandler(forName: "quickPi")
        view.configuration.userContentController.removeAllUserScripts()
        view.stopLoading()
        view.removeFromSuperview()
    }

    /// Give keyboard focus to the current web view, so the page's own autofocus
    /// reaches the composer. A no-op once focus is already inside the web view,
    /// so it never pulls focus back from where the user put it.
    private func focusWebViewIfNeeded() {
        guard let view = webView, view.superview != nil, panel.isKeyWindow else { return }
        if let responder = panel.firstResponder as? NSView, responder === view || responder.isDescendant(of: view) { return }
        panel.makeFirstResponder(view)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === self.webView else { return }
        pageLoaded = true
        // Only once shown: a loading window is not key and must not take focus.
        if phase == .shown { focusWebViewIfNeeded() }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        navigationFailed(webView, error: error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        loadFailed(webView)
    }

    private func navigationFailed(_ view: WKWebView, error: Error) {
        let failure = error as NSError
        if failure.domain == NSURLErrorDomain && failure.code == NSURLErrorCancelled { return }
        // WebKit's legacy FrameLoadInterruptedByPolicyChange means a link was
        // deliberately canceled, for example when it opens in the browser.
        if failure.domain == "WebKitErrorDomain" && failure.code == 102 { return }
        loadFailed(view)
    }

    private func loadFailed(_ view: WKWebView) {
        guard view === webView else { return }
        switch phase {
        case .idle:
            panel.orderOut(nil)
            destroyWebView()
        case .loading, .shown:
            showStatus()
        case .status:
            break
        }
    }

    @objc func hide() {
        guard phase != .idle else { return }
        let wasActive = NSApp.isActive
        phase = .idle
        panel.orderOut(nil)
        panel.alphaValue = 1
        panel.ignoresMouseEvents = false
        // Destroy the page and its web view: the temporary chat lives only there.
        destroyWebView()
        removeStatus()
        gripRect = nil
        // Give focus back only if Quick Pi had taken it.
        if wasActive { previousApp?.activate() }
        previousApp = nil
        // Closed: hand ⌥⌘P back to BB if BB is in front.
        refreshHotKey()
        preload()
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        hide()
        return false
    }

    func windowWillStartLiveResize(_ notification: Notification) {
        if panel.isVisible { userSized = true }
    }

    // MARK: Page messages

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let view = webView, message.webView === view, message.frameInfo.isMainFrame else { return }
        let origin = message.frameInfo.securityOrigin
        guard origin.protocol == quickURL.scheme, origin.host == quickURL.host,
              origin.port == (quickURL.port ?? 0) || (quickURL.port == nil && origin.port == 0)
        else { return }
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        switch type {
        case "ready":
            guard !cardReady, phase == .idle || phase == .loading,
                  (body["launch"] as? String) == launchToken, !launchToken.isEmpty else { return }
            finishLoadingCard()
        case "close":
            hide()
        case "page":
            guard phase == .shown else { return }
            view.evaluateJavaScript("document.getElementById('\(launchGateID)')?.remove()")
            applyPageChrome()
        case "grip":
            let numbers = ["x", "y", "width", "height"].compactMap { (body[$0] as? NSNumber)?.doubleValue }
            guard numbers.count == 4, numbers.allSatisfy({ $0.isFinite && abs($0) < 10_000 }), numbers[2] > 0, numbers[3] > 0 else { return }
            gripRect = CGRect(x: numbers[0], y: numbers[1], width: numbers[2], height: numbers[3])
        case "size":
            guard let height = (body["height"] as? NSNumber)?.doubleValue, height.isFinite, height > 0, height < 10_000 else { return }
            sawSize = true
            requestedHeight = CGFloat(height)
            // While the status card covers a retry, keep its size until the page is ready.
            if phase != .idle, statusView == nil { fitContent(height: CGFloat(height)) }
        default:
            break
        }
    }

    /// Grow or shrink to the page's content, keeping the top edge in place.
    /// Never activates or focuses anything.
    private func fitContent(height: CGFloat) {
        guard panel.isVisible, !userSized, !pageMode, let visible = (panel.screen ?? NSScreen.main)?.visibleFrame else { return }
        let target = min(max(height.rounded(.up), minimumContentHeight), visible.height * 0.85)
        let current = panel.contentRect(forFrameRect: panel.frame)
        let delta = target - current.height
        guard abs(delta) >= 2 else { return }
        var frame = panel.frame
        frame.origin.y -= delta
        frame.size.height += delta
        // Stay on screen: move up rather than past the bottom edge.
        if frame.minY < visible.minY { frame.origin.y = visible.minY }
        if frame.maxY > visible.maxY { frame.origin.y = visible.maxY - frame.height }
        panel.setFrame(frame, display: true, animate: false)
    }

    // MARK: Navigation guard

    private func isBB(_ url: URL) -> Bool {
        url.scheme == quickURL.scheme && url.host == quickURL.host && url.port == quickURL.port
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard webView === self.webView, let url = action.request.url else { return decisionHandler(.cancel) }
        if phase == .idle, action.targetFrame?.isMainFrame == true, !(isBB(url) && url.path == quickPath) {
            decisionHandler(.cancel)
            return
        }
        if isBB(url) || url.absoluteString == "about:blank" { return decisionHandler(.allow) }
        if phase != .idle, url.scheme == "http" || url.scheme == "https" { NSWorkspace.shared.open(url) }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if phase != .idle, webView === self.webView, let url = action.request.url,
           url.scheme == "http" || url.scheme == "https" { NSWorkspace.shared.open(url) }
        return nil
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        navigationFailed(webView, error: error)
    }

    // MARK: Menus

    private func buildMenu() {
        // Without an Edit menu, ⌘C/⌘V/⌘A do not reach the web view.
        let main = NSMenu()
        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Закрыть Quick Pi", action: #selector(hide), keyEquivalent: "w").target = self
        appMenu.addItem(withTitle: "Выйти из Quick Pi", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        main.addItem(appItem)

        let editItem = NSMenuItem()
        let edit = NSMenu(title: "Правка")
        edit.addItem(withTitle: "Отменить", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = edit.addItem(withTitle: "Повторить", action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        edit.addItem(.separator())
        edit.addItem(withTitle: "Вырезать", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Копировать", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Вставить", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Выбрать всё", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = edit
        main.addItem(editItem)
        NSApp.mainMenu = main
    }

    private func buildStatusItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        statusItem.button?.title = "π"
        statusItem.button?.toolTip = "Quick Pi (⌥⌘P)"
        let menu = NSMenu()
        let open = menu.addItem(withTitle: "Открыть Quick Pi", action: #selector(openFromMenu), keyEquivalent: "p")
        open.keyEquivalentModifierMask = [.command, .option]
        open.target = self
        menu.addItem(.separator())
        rightCommandItem = menu.addItem(withTitle: "Открывать двойным правым ⌘", action: #selector(toggleRightCommand), keyEquivalent: "")
        rightCommandItem.target = self
        rightCommandItem.toolTip = "Нужен доступ «Мониторинг ввода». ⌥⌘P работает и без него."
        rightCommandNoteItem = menu.addItem(withTitle: "Нет доступа «Мониторинг ввода». ⌥⌘P работает", action: nil, keyEquivalent: "")
        rightCommandNoteItem.isEnabled = false
        rightCommandSetupItem = menu.addItem(withTitle: "Разрешить «Мониторинг ввода»…", action: #selector(setUpRightCommand), keyEquivalent: "")
        rightCommandSetupItem.target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: "Выйти из Quick Pi", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "")
        menu.delegate = self
        statusItem.menu = menu
    }

    @objc private func openFromMenu() { show() }
}

let app = NSApplication.shared
let controller = QuickPiController()
app.delegate = controller
app.setActivationPolicy(.accessory)
app.run()
