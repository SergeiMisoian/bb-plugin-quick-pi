// Double right ⌘ detector: pure state, no event access, no timers.
//
// It sees only right-Command transitions (from flagsChanged), their times, and
// "something else happened" cancels. It never sees which key was pressed, any
// text, or pointer positions. RightCommandListener feeds it from a passive
// listen-only event tap; Tests/main.swift feeds it synthetic values.
//
// A trigger is two short, clean press+release pairs of the physical right
// Command key. It fires on the second release.

struct RightCommandDoubleTap {
    /// Virtual key code of the physical right Command key (Carbon `kVK_RightCommand`, 0x36).
    static let rightCommandKeyCode: UInt16 = 0x36
    /// Virtual key code of the left Command key (Carbon `kVK_Command`, 0x37). Only used by tests.
    static let leftCommandKeyCode: UInt16 = 0x37

    /// Device-dependent bit for the right Command key: `NX_DEVICERCMDKEYMASK`
    /// (IOKit/hidsystem/IOLLEvent.h), carried in the low bits of CGEventFlags.
    static let deviceRightCommandMask: UInt64 = 0x0000_0010
    /// Device-dependent bit for the left Command key: `NX_DEVICELCMDKEYMASK`.
    static let deviceLeftCommandMask: UInt64 = 0x0000_0008

    /// Device-independent CGEventFlags bits (`maskAlternate`, etc.), restated so this
    /// file needs no CoreGraphics import.
    static let alternateMask: UInt64 = 0x0008_0000 // CGEventFlags.maskAlternate
    static let shiftMask: UInt64 = 0x0002_0000 // CGEventFlags.maskShift
    static let controlMask: UInt64 = 0x0004_0000 // CGEventFlags.maskControl
    static let commandMask: UInt64 = 0x0010_0000 // CGEventFlags.maskCommand
    static let secondaryFnMask: UInt64 = 0x0080_0000 // CGEventFlags.maskSecondaryFn
    /// Caps Lock (`maskAlphaShift`) is a lock state, not a held modifier, so it is
    /// deliberately not in the chord set.
    static let alphaShiftMask: UInt64 = 0x0001_0000

    /// Anything held besides the right Command key turns the tap into a chord.
    static let chordMask: UInt64 = shiftMask | controlMask | alternateMask | secondaryFnMask | deviceLeftCommandMask

    /// Maximum duration of each press and of the gap between taps, in nanoseconds.
    private static let maximumInterval: UInt64 = 300_000_000

    private enum State {
        case idle
        case firstDown(UInt64)
        case firstUp(UInt64)
        case secondDown(UInt64)
    }

    private var state: State = .idle
    /// Last seen state of the right-Command device bit, to spot repeated or
    /// duplicated flags (the same transition reported twice).
    private var rightHeld = false

    /// One flagsChanged event. Returns true exactly when the second clean release
    /// completes a double tap.
    mutating func flagsChanged(keyCode: UInt16, flags: UInt64, at time: UInt64) -> Bool {
        let rightNow = flags & Self.deviceRightCommandMask != 0
        let wasHeld = rightHeld
        rightHeld = rightNow
        // Another modifier changed, or the right-Command bit did not actually change
        // (repeat, duplicate, or a right-Command key code without its device bit).
        guard keyCode == Self.rightCommandKeyCode, rightNow != wasHeld else {
            state = .idle
            return false
        }
        // Any other modifier held at either edge makes this a chord.
        if flags & Self.chordMask != 0 {
            state = .idle
            return false
        }
        if rightNow {
            switch state {
            case .idle:
                state = .firstDown(time)
            case let .firstUp(released):
                // Too slow a pair: this press starts a new first tap instead.
                state = Self.withinLimit(time, since: released) ? .secondDown(time) : .firstDown(time)
            case .firstDown, .secondDown:
                // Unreachable after the rightHeld check; treat as a duplicate.
                state = .idle
            }
            return false
        }
        switch state {
        case let .firstDown(pressed):
            state = Self.withinLimit(time, since: pressed) ? .firstUp(time) : .idle
            return false
        case let .secondDown(pressed):
            state = .idle
            return Self.withinLimit(time, since: pressed)
        case .idle, .firstUp:
            state = .idle
            return false
        }
    }

    /// A key press (including autorepeat), a pointer action, an app switch, sleep,
    /// or a disabled tap: drop any sequence in progress.
    mutating func cancel() {
        state = .idle
    }

    private static func withinLimit(_ time: UInt64, since earlier: UInt64) -> Bool {
        time >= earlier && time - earlier <= maximumInterval
    }
}
