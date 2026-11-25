#!/usr/bin/env python3
"""Drive the running app: find its window, focus it, send real input, screenshot it.

Events go through the window server, so this exercises the same path a human
does — real key presses, real clicks, a real screen capture.

    tools/drive.py check                            # are the permissions granted?
    tools/drive.py windows                          # what is on screen
    tools/drive.py activate
    tools/drive.py click 400 120                    # add 2 to double-click
    tools/drive.py drag 100 120 300 120             # select by dragging
    tools/drive.py type "hello there"
    tools/drive.py keys cmd+b cmd+i opt+delete
    tools/drive.py shot /tmp/out.png                # the whole window
    tools/drive.py shot /tmp/out.png 0 0 820 200    # a window-relative region

Add `--owner NAME` to target a different app; the default is the one this
repo builds. Requires pyobjc.

Posting input needs Accessibility permission and capturing needs Screen
Recording, both granted per terminal app in System Settings > Privacy &
Security. Without them the calls fail silently, so `check` first.
"""

import subprocess
import sys
import time

import Quartz

DEFAULT_OWNER = "bunny-write-2"

# Virtual keycodes for a US layout. Only what shortcuts need — use `type` for
# text, which sends characters directly and does not consult this table.
KEYCODES = {
    "a": 0, "b": 11, "c": 8, "d": 2, "e": 14, "f": 3, "g": 5, "h": 4,
    "i": 34, "j": 38, "k": 40, "l": 37, "m": 46, "n": 45, "o": 31, "p": 35,
    "q": 12, "r": 15, "s": 1, "t": 17, "u": 32, "v": 9, "w": 13, "x": 7,
    "y": 16, "z": 6,
    "0": 29, "1": 18, "2": 19, "3": 20, "4": 21,
    "5": 23, "6": 22, "7": 26, "8": 28, "9": 25,
    "space": 49, "return": 36, "tab": 48, "escape": 53,
    # macOS calls the backspace key "delete"; both names work here.
    "delete": 51, "backspace": 51, "forwarddelete": 117,
    "left": 123, "right": 124, "down": 125, "up": 126,
    "home": 115, "end": 119, "pageup": 116, "pagedown": 121,
}

MODIFIERS = {
    "cmd": Quartz.kCGEventFlagMaskCommand,
    "opt": Quartz.kCGEventFlagMaskAlternate,
    "alt": Quartz.kCGEventFlagMaskAlternate,
    "ctrl": Quartz.kCGEventFlagMaskControl,
    "shift": Quartz.kCGEventFlagMaskShift,
}


def permissions():
    """Both are per-terminal-app TCC grants, and both fail silently without them."""
    from ApplicationServices import AXIsProcessTrusted

    return {
        "Screen Recording": bool(Quartz.CGPreflightScreenCaptureAccess()),
        "Accessibility": bool(AXIsProcessTrusted()),
    }


def require(name):
    granted = permissions()
    if not granted[name]:
        sys.exit(
            f"{name} permission is not granted to this terminal.\n"
            f"Grant it in System Settings > Privacy & Security > {name}, "
            f"then restart the terminal.\n"
            "Without it this call fails silently or returns the desktop only."
        )


def on_screen_windows():
    options = (
        Quartz.kCGWindowListOptionOnScreenOnly
        | Quartz.kCGWindowListExcludeDesktopElements
    )
    return Quartz.CGWindowListCopyWindowInfo(options, Quartz.kCGNullWindowID) or []


def find_window(owner=DEFAULT_OWNER):
    """The largest on-screen window belonging to `owner`.

    A window whose *owner* matches always beats one whose *title* does. The
    terminal running this script usually has the app's name in its title too,
    and is usually the bigger window — matching both equally drives the
    terminal, or a browser tab, instead of the app.
    """
    needle = owner.lower()
    windows = on_screen_windows()

    def matches(window, key):
        return needle in (window.get(key) or "").lower()

    candidates = [w for w in windows if matches(w, "kCGWindowOwnerName")] or [
        w for w in windows if matches(w, "kCGWindowName")
    ]
    if not candidates:
        return None

    def area(window):
        bounds = window["kCGWindowBounds"]
        return bounds["Width"] * bounds["Height"]

    return max(candidates, key=area)


def require_window(owner):
    window = find_window(owner)
    if window is None:
        sys.exit(f"no on-screen window matching {owner!r}; is the app running?")
    return window


def activate(owner=DEFAULT_OWNER):
    """Bring the app forward so its window is on the current Space."""
    window = require_window(owner)
    pid = window["kCGWindowOwnerPID"]

    try:
        from AppKit import NSRunningApplication

        app = NSRunningApplication.runningApplicationWithProcessIdentifier_(pid)
        # 3 == NSApplicationActivateAllWindows | NSApplicationActivateIgnoringOtherApps
        app.activateWithOptions_(3)
    except ImportError:
        subprocess.run(
            [
                "osascript",
                "-e",
                'tell application "System Events" to set frontmost of '
                f"(first process whose unix id is {pid}) to true",
            ],
            capture_output=True,
        )

    time.sleep(0.6)
    return pid


def event_source():
    return Quartz.CGEventSourceCreate(Quartz.kCGEventSourceStateHIDSystemState)


def parse_chord(chord):
    parts = chord.lower().split("+")
    key = parts[-1]

    if key not in KEYCODES:
        sys.exit(f"unknown key {key!r}; known: {', '.join(sorted(KEYCODES))}")

    flags = 0
    for modifier in parts[:-1]:
        if modifier not in MODIFIERS:
            sys.exit(f"unknown modifier {modifier!r}; known: {', '.join(MODIFIERS)}")
        flags |= MODIFIERS[modifier]

    return KEYCODES[key], flags


def send_keys(chords, owner=DEFAULT_OWNER):
    """Send shortcuts, e.g. `cmd+b` or `opt+delete`."""
    require("Accessibility")
    # Parse every chord before sending any, so a typo does not half-apply.
    parsed = [(chord, *parse_chord(chord)) for chord in chords]

    pid = activate(owner)
    source = event_source()

    for chord, keycode, flags in parsed:
        for pressed in (True, False):
            event = Quartz.CGEventCreateKeyboardEvent(source, keycode, pressed)
            Quartz.CGEventSetFlags(event, flags)
            # Target the process directly, so focus races cannot swallow it.
            Quartz.CGEventPostToPid(pid, event)
            time.sleep(0.02)

        time.sleep(0.12)
        print(f"sent {chord}")


def type_text(text, owner=DEFAULT_OWNER):
    """Type literal text.

    Sends each character as a unicode payload rather than a keycode, so
    punctuation and accented letters do not need a keycode table or a guess
    about the keyboard layout.
    """
    require("Accessibility")
    pid = activate(owner)
    source = event_source()

    for character in text:
        for pressed in (True, False):
            event = Quartz.CGEventCreateKeyboardEvent(source, 0, pressed)
            Quartz.CGEventKeyboardSetUnicodeString(event, len(character), character)
            Quartz.CGEventPostToPid(pid, event)
            time.sleep(0.01)

        time.sleep(0.03)

    print(f"typed {text!r}")


def post_mouse(source, kind, point, pause=0.08, clicks=None):
    event = Quartz.CGEventCreateMouseEvent(source, kind, point, Quartz.kCGMouseButtonLeft)
    if clicks is not None:
        Quartz.CGEventSetIntegerValueField(event, Quartz.kCGMouseEventClickState, clicks)
    Quartz.CGEventPost(Quartz.kCGHIDEventTap, event)
    time.sleep(pause)


def window_point(window, x, y):
    """Turn window-relative logical coordinates into screen ones."""
    bounds = window["kCGWindowBounds"]
    return (bounds["X"] + float(x), bounds["Y"] + float(y))


def click(x, y, owner=DEFAULT_OWNER, times=1):
    """Click a window-relative point; `times` 2 double-clicks, 3 triple-clicks.

    iced works out the click kind itself, counting presses that land within
    300ms and 6px of each other, so the repeats go out tight together.
    """
    require("Accessibility")

    window = require_window(owner)
    activate(owner)

    point = window_point(window, x, y)
    source = event_source()

    post_mouse(source, Quartz.kCGEventMouseMoved, point)

    for press in range(1, times + 1):
        post_mouse(source, Quartz.kCGEventLeftMouseDown, point, pause=0.02, clicks=press)
        post_mouse(source, Quartz.kCGEventLeftMouseUp, point, pause=0.02, clicks=press)

    time.sleep(0.2)
    print(f"clicked {point}" + (f" x{times}" if times > 1 else ""))


def drag(x1, y1, x2, y2, owner=DEFAULT_OWNER):
    """Drag-select from one window-relative point to another."""
    require("Accessibility")

    window = require_window(owner)
    activate(owner)

    start = window_point(window, x1, y1)
    end = window_point(window, x2, y2)
    source = event_source()

    # Move first: iced only knows where the pointer is from move events.
    post_mouse(source, Quartz.kCGEventMouseMoved, start, pause=0.04)
    post_mouse(source, Quartz.kCGEventLeftMouseDown, start, pause=0.04)

    # Intermediate moves, or the widget never sees a drag.
    steps = 8
    for i in range(1, steps + 1):
        point = (
            start[0] + (end[0] - start[0]) * i / steps,
            start[1] + (end[1] - start[1]) * i / steps,
        )
        post_mouse(source, Quartz.kCGEventLeftMouseDragged, point, pause=0.04)

    post_mouse(source, Quartz.kCGEventLeftMouseUp, end, pause=0.04)

    time.sleep(0.2)
    print(f"dragged {start} -> {end}")


def shot(path, owner=DEFAULT_OWNER, region=None):
    """Capture the window, or a window-relative region of the screen."""
    require("Screen Recording")
    window = require_window(owner)

    if region is None:
        command = ["screencapture", "-x", "-o", "-l", str(window["kCGWindowNumber"]), path]
    else:
        x, y, width, height = (float(value) for value in region)
        left, top = window_point(window, x, y)
        command = ["screencapture", "-x", "-o", "-R", f"{left},{top},{width},{height}", path]

    result = subprocess.run(command, capture_output=True, text=True)
    if result.returncode != 0:
        sys.exit(f"screencapture failed: {result.stderr.strip()}")

    bounds = window["kCGWindowBounds"]
    print(f"wrote {path} ({int(bounds['Width'])}x{int(bounds['Height'])} logical)")


def list_windows():
    for window in on_screen_windows():
        bounds = window["kCGWindowBounds"]
        print(
            f"{window['kCGWindowNumber']:>7}  pid={window['kCGWindowOwnerPID']:<7}"
            f" {window.get('kCGWindowOwnerName')!r} {window.get('kCGWindowName') or ''!r}"
            f" {int(bounds['Width'])}x{int(bounds['Height'])}"
        )


def main():
    args = sys.argv[1:]
    owner = DEFAULT_OWNER

    if "--owner" in args:
        index = args.index("--owner")
        if index + 1 >= len(args):
            sys.exit("--owner needs a name")
        owner = args[index + 1]
        args = args[:index] + args[index + 2 :]

    if not args:
        sys.exit(__doc__)

    command, args = args[0], args[1:]

    if command == "check":
        for name, granted in permissions().items():
            print(f"{name:<18} {'granted' if granted else 'NOT GRANTED'}")
    elif command == "windows":
        list_windows()
    elif command == "activate":
        activate(owner)
        print("activated")
    elif command == "click":
        if len(args) < 2:
            sys.exit("usage: drive.py click X Y [TIMES]")
        click(args[0], args[1], owner, times=int(args[2]) if len(args) > 2 else 1)
    elif command == "drag":
        if len(args) < 4:
            sys.exit("usage: drive.py drag X1 Y1 X2 Y2")
        drag(*args[:4], owner=owner)
    elif command == "type":
        if not args:
            sys.exit('usage: drive.py type "some text"')
        type_text(" ".join(args), owner)
    elif command == "keys":
        if not args:
            sys.exit("usage: drive.py keys CHORD [CHORD ...]")
        send_keys(args, owner)
    elif command == "shot":
        if not args:
            sys.exit("usage: drive.py shot OUT.png [X Y W H]")
        shot(args[0], owner, region=args[1:5] if len(args) >= 5 else None)
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
