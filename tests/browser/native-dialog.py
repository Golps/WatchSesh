"""Exercise only the native WatchSesh prompt in CI's private Xvfb/D-Bus session."""
import os
import pathlib
import re
import sys
import time

import gi

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi, GLib  # noqa: E402


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


# No default desktop, generic window targeting or keyboard shortcuts.
action, profile, host = sys.argv[1:]
require(os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted", "Use an isolated hosted runner")
require(os.environ.get("GITHUB_ACTIONS") == "true" and os.environ.get("DISPLAY", "").startswith(":"),
        "Expected the private CI display")
require(action in ("Allow", "Deny") and host in ("watchsesh.com",),
        "Unexpected test decision or site")
require(pathlib.Path(profile).parent.name.startswith("watchsesh-browser-"), "Test profile required")
Atspi.init()


def belongs_to_test(app):
    try:
        args = pathlib.Path(f"/proc/{app.get_process_id()}/cmdline").read_bytes().split(b"\0")
        observed.add("application")
        if f"--user-data-dir={profile}".encode() not in args:
            return False
        observed.add("test profile")
        if not any(arg.startswith(b"--host-resolver-rules=MAP watchsesh.com:443 127.0.0.1:")
                   for arg in args):
            return False
        return True
    except (FileNotFoundError, PermissionError, GLib.Error):
        return False


def children(node):
    return (node.get_child_at_index(i) for i in range(node.get_child_count()))


def walk(node):
    if not node or node.get_role_name().startswith("document"):
        return
    yield node
    for child in children(node):
        yield from walk(child)


def visible(node):
    states = node.get_state_set()
    return states.contains(Atspi.StateType.SHOWING) and states.contains(Atspi.StateType.VISIBLE)


def target(app):
    for dialog in walk(app):
        role = dialog.get_role_name()
        if role not in ("dialog", "alert", "frame", "window"):
            continue
        observed.add(role)
        if not visible(dialog):
            continue
        observed.add("visible " + role)
        nodes = list(walk(dialog))
        texts = {re.sub(r'[\u200e\u200f]', '', n.get_name() or "").strip() for n in nodes}
        if any("additional permissions" in t for t in texts):
            observed.add("permission request")
        if not any(re.fullmatch(r'["“]WatchSesh["”] has requested additional permissions\.', t)
                   for t in texts):
            continue
        observed.add("matching title")
        hosts = [t for t in texts if "read and change your data" in t.lower()]
        if not hosts:
            observed.add("no host label")
            continue
        require(hosts == [f"Read and change your data on {host}"], "Unexpected permission scope")
        observed.add("exact site")
        choices = [n for n in nodes if n.get_role() == Atspi.Role.PUSH_BUTTON and visible(n)
                   and n.get_name() in ("Allow", "Deny")]
        if sorted(n.get_name() for n in choices) != ["Allow", "Deny"]:
            continue
        observed.add("choices")
        button = next(n for n in choices if n.get_name() == action)
        if button.get_state_set().contains(Atspi.StateType.ENABLED):
            yield button


deadline = time.monotonic() + 12
observed = set()
while time.monotonic() < deadline:
    try:
        desktop = Atspi.get_desktop(0)
        if desktop.get_child_count():
            observed.add("registered client")
        apps = [a for a in children(desktop) if a is not None and belongs_to_test(a)]
        if apps:
            observed.add("test process")
        buttons = [button for app in apps for button in target(app)]
    except GLib.Error:
        observed.add("accessibility service starting")
        time.sleep(0.15)
        continue
    # A native prompt can be exposed inside both a frame and a dialog.
    buttons = list(dict.fromkeys(buttons))
    require(len(buttons) <= 1, "More than one native permission dialog")
    if buttons:
        button = buttons[0]
        require(button.get_n_actions() == 1 and button.get_action_name(0) in ("click", "press", "activate"),
                "Unknown permission button action")
        require(button.do_action(0), "Native button did not respond")
        print(f"Native Chrome dialog: WatchSesh / {host} / {action}")
        break
    time.sleep(0.15)
else:
    raise RuntimeError("No matching native prompt. Recognized: " + ", ".join(sorted(observed)))
