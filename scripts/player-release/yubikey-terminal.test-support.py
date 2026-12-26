"""Runs the helper's own terminal code (yubikey-sign.py) on a pseudo-terminal, for yubikey.test.ts.

python3 -I -B yubikey-terminal.test-support.py <pin|SIGTERM|SIGHUP>

The child loads the helper, makes the pseudo-terminal its controlling terminal and points its
standard input, output and error at /dev/null, so a PIN read from anywhere but /dev/tty is empty.
It asks for the PIN as the helper does. The parent waits for the prompt, reads whether echo is
off, then types a PIN or sends the signal, and reads whether echo is back. One line of JSON.
"""

import importlib.util
import json
import os
import select
import signal
import sys
import termios
import time

DEADLINE_SECONDS = 10
PIN = "135792"

here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("yubikey_sign", os.path.join(here, "yubikey-sign.py"))
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)

action = sys.argv[1]
pid, master = os.forkpty()
if pid == 0:
    os.dup(0)  # an open descriptor keeps the terminal, which /dev/tty then reaches
    null = os.open(os.devnull, os.O_RDWR)
    for fd in (0, 1, 2):
        os.dup2(null, fd)
    helper.stop_through_finally()
    try:
        terminal = helper.open_terminal()
        pin = helper.ask_pin(terminal, 1)
        terminal.write(f"read {len(pin)} characters, {'the PIN' if pin == PIN else 'not the PIN'}\n")
        terminal.flush()
    except SystemExit:
        os._exit(3)
    os._exit(0)

shown = b""
deadline = time.monotonic() + DEADLINE_SECONDS


def read_until(text):
    global shown
    while text not in shown:
        left = deadline - time.monotonic()
        ready, _, _ = select.select([master], [], [], max(left, 0))
        if not ready:
            return False
        try:
            chunk = os.read(master, 1024)
        except OSError:
            return False
        if not chunk:
            return False
        shown += chunk
    return True


def echo():
    return bool(termios.tcgetattr(master)[3] & termios.ECHO)


result = {"prompt": read_until(b"PIN of YubiKey 1: ")}
result["echoWhileAsking"] = echo()
if not result["prompt"]:
    pass  # the child asked nowhere this side can see, or has gone: say so, and wait for it
elif action == "pin":
    os.write(master, (PIN + "\n").encode("ascii"))
else:
    os.kill(pid, getattr(signal, action))
# Read on until the child has gone: on macOS a terminal with unread output does not close, so a
# child that writes as it leaves would wait for this side for ever.
status = None
while status is None and time.monotonic() < deadline:
    ready, _, _ = select.select([master], [], [], 0.05)
    if ready:
        try:
            shown += os.read(master, 1024)
        except OSError:
            pass
    done, code = os.waitpid(pid, os.WNOHANG)
    if done == pid:
        status = code
        result["exit"] = os.waitstatus_to_exitcode(code)
if status is None:
    os.kill(pid, signal.SIGKILL)
    os.waitpid(pid, 0)
    result["exit"] = "killed after the deadline"
# Linux lets the child leave with its last line still unread (after this side's read, before its
# waitpid): read what it left, up to end of file (macOS) or EIO (Linux).
while select.select([master], [], [], 0)[0]:
    try:
        chunk = os.read(master, 1024)
    except OSError:
        break
    if not chunk:
        break
    shown += chunk
result["echoAfter"] = echo()
result["shown"] = shown.decode("utf-8", "replace")
print(json.dumps(result))
