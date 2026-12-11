// Unit check for RightCommandDoubleTap. Built by macos/test.sh together with
// QuickPi/RightCommandDoubleTap.swift only: no event tap, no CoreGraphics, no
// permissions. Every input below is a synthetic key code, flag word and time.

import Foundation

typealias D = RightCommandDoubleTap

let right = D.rightCommandKeyCode
let left = D.leftCommandKeyCode
let leftShiftKeyCode: UInt16 = 0x38 // kVK_Shift
let rightDown = D.commandMask | D.deviceRightCommandMask
let leftDown = D.commandMask | D.deviceLeftCommandMask
let none: UInt64 = 0

enum Step {
    case flags(UInt16, UInt64, TimeInterval)
    case cancel
}

/// Feeds the steps and returns the indices of steps that fired.
func run(_ steps: [Step], detector: D = D()) -> [Int] {
    var d = detector
    var fired: [Int] = []
    for (index, step) in steps.enumerated() {
        switch step {
        case let .flags(code, flags, time):
            let nanoseconds = UInt64((time * 1_000_000_000).rounded())
            if d.flagsChanged(keyCode: code, flags: flags, at: nanoseconds) { fired.append(index) }
        case .cancel:
            d.cancel()
        }
    }
    return fired
}

/// Press at `at`, release `hold` later.
func tap(_ code: UInt16 = right, down: UInt64 = rightDown, up: UInt64 = none, at: TimeInterval, hold: TimeInterval = 0.08) -> [Step] {
    [.flags(code, down, at), .flags(code, up, at + hold)]
}

var failures = 0
var count = 0

func check(_ name: String, _ steps: [Step], fires expected: [Int]) {
    count += 1
    let got = run(steps)
    if got == expected {
        print("ok   \(name)")
    } else {
        failures += 1
        print("FAIL \(name): fired at \(got), expected \(expected)")
    }
}

// Right vs left.
check("clean double right ⌘ fires on the second release only",
      tap(at: 1.0) + tap(at: 1.2), fires: [3])
check("a single right ⌘ tap does not fire",
      tap(at: 1.0), fires: [])
check("double left ⌘ never fires",
      tap(left, down: leftDown, at: 1.0) + tap(left, down: leftDown, at: 1.2), fires: [])
check("right ⌘ key code without the right device bit is ignored",
      tap(down: D.commandMask, at: 1.0) + tap(down: D.commandMask, at: 1.2), fires: [])
check("left then right ⌘ does not count as a pair",
      tap(left, down: leftDown, at: 1.0) + tap(at: 1.2), fires: [])
check("double right ⌥ remains available to BB Voice",
      tap(0x3D, down: D.alternateMask | 0x40, at: 1.0)
          + tap(0x3D, down: D.alternateMask | 0x40, at: 1.2), fires: [])

// Command chords on either tap.
check("shift held during the first tap",
      [.flags(leftShiftKeyCode, D.shiftMask, 0.9)] + tap(down: rightDown | D.shiftMask, up: D.shiftMask, at: 1.0)
          + [.flags(leftShiftKeyCode, none, 1.1)] + tap(at: 1.2), fires: [])
check("Option held during the second tap",
      tap(at: 1.0) + [.flags(0x3A, D.alternateMask, 1.15)]
          + tap(down: rightDown | D.alternateMask, up: D.alternateMask, at: 1.2), fires: [])
check("left ⌘ also held during the second tap",
      tap(at: 1.0) + [.flags(left, leftDown, 1.15)]
          + tap(down: rightDown | D.deviceLeftCommandMask, up: leftDown, at: 1.2), fires: [])
check("neither tap is eligible while left ⌘ stays down",
      tap(down: rightDown | leftDown, up: leftDown, at: 1.0)
          + tap(down: rightDown | leftDown, up: leftDown, at: 1.2), fires: [])
check("key press inside the first tap (⌘ chord)",
      [.flags(right, rightDown, 1.0), .cancel, .flags(right, none, 1.08)] + tap(at: 1.2), fires: [])
check("key press inside the second tap (⌘ chord)",
      tap(at: 1.0) + [.flags(right, rightDown, 1.2), .cancel, .flags(right, none, 1.28)], fires: [])
check("autorepeat key presses inside the second tap",
      tap(at: 1.0) + [.flags(right, rightDown, 1.2), .cancel, .cancel, .cancel, .flags(right, none, 1.28)], fires: [])
check("key press between the taps",
      tap(at: 1.0) + [.cancel] + tap(at: 1.2), fires: [])
check("another modifier pressed and released between the taps",
      tap(at: 1.0) + [.flags(leftShiftKeyCode, D.shiftMask, 1.1), .flags(leftShiftKeyCode, none, 1.12)] + tap(at: 1.2), fires: [])
check("caps lock on is not a chord",
      tap(down: rightDown | D.alphaShiftMask, up: D.alphaShiftMask, at: 1.0)
          + tap(down: rightDown | D.alphaShiftMask, up: D.alphaShiftMask, at: 1.2), fires: [3])

// Repeats and duplicate flags.
check("duplicate press flags reset the sequence",
      [.flags(right, rightDown, 1.0), .flags(right, rightDown, 1.05), .flags(right, none, 1.08)] + tap(at: 1.2), fires: [])
check("duplicate release flags reset the sequence",
      [.flags(right, rightDown, 1.0), .flags(right, none, 1.08), .flags(right, none, 1.09)] + tap(at: 1.2), fires: [])
check("after a duplicate, a fresh clean pair still fires",
      [.flags(right, rightDown, 1.0), .flags(right, rightDown, 1.05), .flags(right, none, 1.08)]
          + tap(at: 1.3) + tap(at: 1.5), fires: [6])
check("triple tap fires once",
      tap(at: 1.0) + tap(at: 1.2) + tap(at: 1.4), fires: [3])
check("four taps fire twice, once per pair",
      tap(at: 1.0) + tap(at: 1.2) + tap(at: 1.4) + tap(at: 1.6), fires: [3, 7])

// Holds and slow pairs, with boundaries (limits are inclusive, 0.30 s each).
check("long first hold",
      tap(at: 1.0, hold: 0.31) + tap(at: 1.5), fires: [])
check("long second hold",
      tap(at: 1.0) + tap(at: 1.2, hold: 0.31), fires: [])
check("holds exactly at the limit fire",
      tap(at: 1.0, hold: 0.30) + tap(at: 1.5, hold: 0.30), fires: [3])
check("slow pair (gap just over the limit)",
      tap(at: 1.0, hold: 0.1) + tap(at: 1.41), fires: [])
check("gap exactly at the limit fires",
      tap(at: 1.0, hold: 0.1) + tap(at: 1.4), fires: [3])
check("after a slow pair the late tap starts a new pair",
      tap(at: 1.0) + tap(at: 2.0) + tap(at: 2.2), fires: [5])
check("time going backwards does not fire",
      tap(at: 1.0) + [.flags(right, rightDown, 0.5), .flags(right, none, 0.55)], fires: [])

// Resets: app switch, sleep/wake, pointer, disabled tap all call cancel().
check("reset between the taps",
      tap(at: 1.0) + [.cancel] + tap(at: 1.2), fires: [])
check("reset during the second press",
      tap(at: 1.0) + [.flags(right, rightDown, 1.2), .cancel, .flags(right, none, 1.25)], fires: [])
check("reset then a fresh pair fires",
      tap(at: 1.0) + [.cancel] + tap(at: 2.0) + tap(at: 2.2), fires: [6])

print(failures == 0 ? "\(count) checks passed" : "\(failures) of \(count) checks failed")
exit(failures == 0 ? 0 : 1)
