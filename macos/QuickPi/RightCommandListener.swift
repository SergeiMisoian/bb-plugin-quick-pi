// Opt-in double right ⌘ trigger: a passive, listen-only CoreGraphics session
// event tap on the main run loop.
//
// - Needs only Input Monitoring (CGPreflightListenEventAccess /
//   CGRequestListenEventAccess). No Accessibility, no event suppression or
//   injection: the tap is .listenOnly and returns every event unchanged.
// - Off by default. Nothing here runs, and macOS is never asked, until the
//   person turns the switch on from the menu bar. At launch an enabled switch
//   only checks whether access is already granted (preflight, no prompt).
// - The callback reads the key code only from flagsChanged (modifier keys).
//   A keyDown, including autorepeat, is used only as "cancel the tap in
//   progress"; its key code and text are never read. Pointer events likewise
//   only cancel. Nothing is recorded or logged.
// - Work in the callback is a few comparisons; a completed double tap
//   schedules at most one pending main-queue call. Events are not retained.
// - Secure Input (password fields) withholds key events from listen-only taps;
//   the double tap then simply does not fire and ⌥⌘P stays available.

import CoreGraphics
import Foundation

final class RightCommandListener {
    enum Status {
        /// Not listening (switch off, or stopped).
        case off
        /// Switch on, but macOS has not granted Input Monitoring (or the tap could not be created).
        case needsPermission
        /// Listening.
        case active
    }

    private(set) var status: Status = .off
    private var tap: CFMachPort?
    private var source: CFRunLoopSource?
    private var detector = RightCommandDoubleTap()
    /// At most one trigger waits on the main queue.
    private var triggerPending = false
    /// Invalidates a trigger queued before an app change, sleep, or stop.
    private var triggerGeneration = 0
    private let onTrigger: () -> Void

    init(onTrigger: @escaping () -> Void) {
        self.onTrigger = onTrigger
    }

    deinit { stop() }

    /// Input Monitoring already granted? Never prompts.
    static var hasPermission: Bool { CGPreflightListenEventAccess() }

    /// Start only if macOS already granted access. Never prompts; safe at launch
    /// and on app activation.
    @discardableResult
    func startIfPermitted() -> Bool {
        guard Self.hasPermission else {
            stop()
            status = .needsPermission
            return false
        }
        if let tap, status == .active, CGEvent.tapIsEnabled(tap: tap) { return true }
        stop()
        return installTap()
    }

    /// Explicit menu action only: asks macOS for Input Monitoring if needed
    /// (the system may show its prompt or add Quick Pi to the list), then starts.
    @discardableResult
    func requestAndStart() -> Bool {
        if startIfPermitted() { return true }
        if CGRequestListenEventAccess() { return installTap() }
        status = .needsPermission
        return false
    }

    /// Remove the tap from the run loop and invalidate it. Idempotent.
    func stop() {
        resetSequence()
        if let tap {
            CGEvent.tapEnable(tap: tap, enable: false)
        }
        if let source {
            CFRunLoopRemoveSource(CFRunLoopGetMain(), source, .commonModes)
        }
        if let tap {
            CFMachPortInvalidate(tap)
        }
        source = nil
        tap = nil
        status = .off
    }

    /// App switch, sleep or wake: forget any tap in progress.
    func resetSequence() {
        detector = RightCommandDoubleTap()
        triggerPending = false
        triggerGeneration &+= 1
    }

    // MARK: Tap

    private static let eventMask: CGEventMask = {
        let types: [CGEventType] = [.flagsChanged, .keyDown, .leftMouseDown, .rightMouseDown, .otherMouseDown, .scrollWheel]
        return types.reduce(CGEventMask(0)) { $0 | (CGEventMask(1) << CGEventMask($1.rawValue)) }
    }()

    private func installTap() -> Bool {
        if status == .active, tap != nil { return true }
        precondition(Thread.isMainThread)
        let context = Unmanaged.passUnretained(self).toOpaque()
        guard let port = CGEvent.tapCreate(
            tap: .cgSessionEventTap,
            place: .tailAppendEventTap,
            options: .listenOnly,
            eventsOfInterest: Self.eventMask,
            callback: { _, type, event, context in
                if let context {
                    Unmanaged<RightCommandListener>.fromOpaque(context).takeUnretainedValue().handle(type: type, event: event)
                }
                // Listen-only: the event passes on untouched and is not retained.
                return Unmanaged.passUnretained(event)
            },
            userInfo: context
        ) else {
            status = .needsPermission
            return false
        }
        guard let loopSource = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, port, 0) else {
            CFMachPortInvalidate(port)
            status = .needsPermission
            return false
        }
        CFRunLoopAddSource(CFRunLoopGetMain(), loopSource, .commonModes)
        CGEvent.tapEnable(tap: port, enable: true)
        tap = port
        source = loopSource
        resetSequence()
        status = .active
        return true
    }

    /// Runs on the main run loop for every event in the mask. Keep it short.
    private func handle(type: CGEventType, event: CGEvent) {
        switch type {
        case .flagsChanged:
            // Modifier keys only: the key code tells right ⌘ from the others.
            // CoreGraphics supplies nanoseconds since startup. Ignore events without a timestamp.
            guard event.timestamp > 0 else {
                resetSequence()
                return
            }
            let keyCode = UInt16(truncatingIfNeeded: event.getIntegerValueField(.keyboardEventKeycode))
            let fired = detector.flagsChanged(keyCode: keyCode, flags: event.flags.rawValue, at: event.timestamp)
            if fired { scheduleTrigger() }
        case .tapDisabledByTimeout, .tapDisabledByUserInput:
            resetSequence()
            if let tap, status == .active { CGEvent.tapEnable(tap: tap, enable: true) }
        default:
            // keyDown (incl. autorepeat), mouse down, scroll: cancel only.
            // Nothing about the event is read.
            detector.cancel()
        }
    }

    private func scheduleTrigger() {
        guard !triggerPending else { return }
        triggerPending = true
        let generation = triggerGeneration
        DispatchQueue.main.async { [weak self] in
            guard let self, self.triggerPending,
                  self.triggerGeneration == generation, self.status == .active
            else { return }
            self.triggerPending = false
            self.onTrigger()
        }
    }
}
