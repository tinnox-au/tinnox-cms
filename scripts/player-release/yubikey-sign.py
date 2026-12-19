"""A root key on a YubiKey: the release tool's only way to reach one (yubikey.ts).

The release tool runs this file with the Python interpreter of YubiKey Manager (ykman), which
holds Yubico's library yubikit, so nothing is added to the repository's lockfile. It is run as
`python -I yubikey-sign.py ...` so that nothing from the working directory, PYTHONPATH or the
user's site packages is imported.

Two forms, each answering with one line of JSON on standard output:

  public <serial>
      Reads the key in PIV slot 9c (SIGNATURE) of the YubiKey with that serial number: its
      public half and how it was made. Asks for no PIN and signs nothing.

  sign <serial> <expected public key, base64>
      Reads the message to sign from standard input, then checks that slot 9c holds the expected
      key before it asks for anything, so a PIN is never typed for the wrong YubiKey. Then asks
      for the PIN on the terminal (/dev/tty, never standard input, an argument or the
      environment), asks for a touch, and answers with the plain Ed25519 signature (RFC 8032) of
      the message, which the YubiKey makes over the whole message. A PIN that is not 6 to 8
      characters is refused before it is sent, so it costs no try, and a wrong PIN is never tried
      again.

Only a YubiKey plugged into USB is used, never one on an NFC reader. The helper needs a POSIX
terminal: it does not run on Windows or in CI.

The release tool judges every answer: the key's kind, origin and policies, and the signature,
which it checks with the public key before it uses it. A refusal is one line on standard error
and exit status 1; it never holds the PIN.
"""

import base64
import json
import os
import re
import signal
import sys

# The longest message a YubiKey 5 signs with an Ed25519 key in PIV over USB: yubikit sends one
# command of at most 3062 bytes, 17 of them framing (yubikey.ts, YUBIKEY_MESSAGE_MAX_BYTES).
MESSAGE_MAX_BYTES = 3045
PIN_BYTES = (6, 8)
SERIAL = re.compile(r"^[0-9]{1,10}$")


class Refusal(Exception):
    pass


def usage():
    return Refusal(
        "usage: yubikey-sign.py public <serial> | sign <serial> <expected public key>"
    )


def parse(argv):
    if len(argv) == 2 and argv[0] == "public":
        form, serial, expected = "public", argv[1], None
    elif len(argv) == 3 and argv[0] == "sign":
        form, serial, expected = "sign", argv[1], argv[2]
    else:
        raise usage()
    if not SERIAL.match(serial):
        raise Refusal("the serial number must be digits only")
    if expected is not None:
        try:
            raw = base64.b64decode(expected, validate=True)
        except ValueError:
            raw = b""
        if len(raw) != 32:
            raise Refusal("the expected public key is not the base64 of 32 bytes")
        expected = raw
    return form, int(serial), expected


def read_message():
    data = sys.stdin.buffer.read(MESSAGE_MAX_BYTES + 1)
    if len(data) == 0:
        raise Refusal("no message to sign on standard input")
    if len(data) > MESSAGE_MAX_BYTES:
        raise Refusal(f"the message is over {MESSAGE_MAX_BYTES} bytes")
    return data


def open_terminal():
    """The terminal, for the PIN and the touch prompt; never standard input.

    Opened as Python's getpass opens it: a terminal cannot seek, so open(..., "r+") refuses it.
    """
    import io

    try:
        fd = os.open("/dev/tty", os.O_RDWR | os.O_NOCTTY)
    except OSError as error:
        raise Refusal(f"the PIN is asked on a terminal, and none opens ({error.strerror})")
    return io.TextIOWrapper(io.FileIO(fd, "r+"), encoding="utf-8", write_through=True)


def ask_pin(terminal, serial):
    import termios

    fd = terminal.fileno()
    old = termios.tcgetattr(fd)
    new = termios.tcgetattr(fd)
    new[3] &= ~termios.ECHO
    try:
        # Echo goes off before the prompt shows, so nothing typed at the prompt is ever echoed.
        termios.tcsetattr(fd, termios.TCSAFLUSH, new)
        terminal.write(f"PIN of YubiKey {serial}: ")
        terminal.flush()
        pin = read_line(fd)
    finally:
        termios.tcsetattr(fd, termios.TCSAFLUSH, old)
        terminal.write("\n")
        terminal.flush()
    return pin


def read_line(fd):
    """One line typed on the terminal, without its end (what was typed, when the input ends).

    Never waits in a read. Python runs a signal's handler between its own steps, not inside a
    read: a stop signal that came just before a read of the terminal began would leave the read
    waiting for a key, and echo off for good. So the wait is on the terminal and on a pipe that
    every signal writes a byte to (signal.set_wakeup_fd), and the handler runs as the loop goes
    round, before the next wait.
    """
    import select

    wake, woken = os.pipe()
    os.set_blocking(woken, False)
    earlier = signal.set_wakeup_fd(woken)
    line = b""
    try:
        while not line.endswith(b"\n"):
            ready, _, _ = select.select([fd, wake], [], [])
            if wake in ready:
                os.read(wake, 64)
                continue
            chunk = os.read(fd, 64)
            if not chunk:
                break
            line += chunk
    finally:
        signal.set_wakeup_fd(earlier)
        os.close(wake)
        os.close(woken)
    return line.decode("utf-8").rstrip("\r\n")


def stop(signum, frame):
    """SIGTERM or SIGHUP (the tool's time limit, a closed terminal): leave through every finally,
    so the terminal gets its echo back."""
    raise SystemExit("stopped")


def stop_through_finally():
    """Python's own SIGTERM and SIGHUP end the process without running a finally; these do not.
    SIGQUIT and SIGKILL still leave echo off, as they leave any program that turned it off."""
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGHUP, stop)


def open_piv(serial):
    from ykman.device import list_all_devices
    from yubikit.core import TRANSPORT
    from yubikit.core.smartcard import SmartCardConnection
    from yubikit.piv import PivSession

    found = [
        device
        for device, info in list_all_devices([SmartCardConnection])
        if info.serial == serial
    ]
    if len(found) == 0:
        raise Refusal(f"no YubiKey with serial {serial} is plugged in")
    if len(found) > 1:
        raise Refusal(f"two YubiKeys answer to serial {serial}")
    connection = found[0].open_connection(SmartCardConnection)
    if connection.transport != TRANSPORT.USB:
        connection.close()
        raise Refusal(f"YubiKey {serial} is not on USB; a root signs plugged in, never over NFC")
    return connection, PivSession(connection)


def describe(piv):
    from yubikit.core import NotSupportedError
    from yubikit.core.smartcard import ApduError
    from yubikit.piv import SLOT
    from cryptography.hazmat.primitives import serialization

    try:
        metadata = piv.get_slot_metadata(SLOT.SIGNATURE)
    except NotSupportedError:
        raise Refusal("this YubiKey cannot report its keys (firmware 5.3 or later is needed)")
    except ApduError:
        raise Refusal("there is no key in PIV slot 9c of this YubiKey")
    raw = b""
    try:
        raw = metadata.public_key.public_bytes(
            serialization.Encoding.Raw, serialization.PublicFormat.Raw
        )
    except Exception:
        pass
    return {
        "keyType": metadata.key_type.name,
        "generated": bool(metadata.generated),
        "pinPolicy": metadata.pin_policy.name,
        "touchPolicy": metadata.touch_policy.name,
        "publicKey": base64.b64encode(raw).decode("ascii"),
    }, raw


def sign(piv, serial, expected, message):
    from yubikit.core import InvalidPinError, NotSupportedError
    from yubikit.core.smartcard import ApduError
    from yubikit.piv import KEY_TYPE, SLOT

    if len(message) > MESSAGE_MAX_BYTES:
        raise Refusal(f"the message is over {MESSAGE_MAX_BYTES} bytes; a YubiKey signs no more")
    about, raw = describe(piv)
    if about["keyType"] != "ED25519" or raw != expected:
        raise Refusal(
            f"slot 9c of YubiKey {serial} does not hold the expected root key; no PIN was asked"
        )
    if (
        not about["generated"]
        or about["pinPolicy"] != "ALWAYS"
        or about["touchPolicy"] != "ALWAYS"
    ):
        raise Refusal(
            f"the key of YubiKey {serial} is not made on it with the PIN and a touch at every use; no PIN was asked"
        )
    attempts = piv.get_pin_attempts()
    if attempts == 0:
        raise Refusal(f"the PIN of YubiKey {serial} is blocked; unblock it with the PUK first")
    terminal = open_terminal()
    try:
        if attempts == 1:
            terminal.write(f"One PIN try is left on YubiKey {serial}.\n")
        pin = ask_pin(terminal, serial)
        if not PIN_BYTES[0] <= len(pin.encode("utf-8")) <= PIN_BYTES[1]:
            pin = None
            raise Refusal(
                f"a PIN is 6 to 8 characters; nothing was sent to YubiKey {serial}, so no try was used"
            )
        try:
            piv.verify_pin(pin)
        except InvalidPinError as error:
            raise Refusal(
                f"wrong PIN for YubiKey {serial}; {error.attempts_remaining} tries left before it locks"
            )
        finally:
            pin = None
        terminal.write(f"Touch YubiKey {serial} now (its light blinks).\n")
        terminal.flush()
        try:
            signature = piv.sign(SLOT.SIGNATURE, KEY_TYPE.ED25519, message, None)
        except NotSupportedError:
            raise Refusal(f"the message is too long for YubiKey {serial} to sign")
        except ApduError as error:
            raise Refusal(
                f"YubiKey {serial} did not sign (status {error.sw:04X}): no touch in time, or it refused; run again"
            )
    finally:
        terminal.close()
    if len(signature) != 64:
        raise Refusal(f"YubiKey {serial} answered with no 64-byte signature")
    return {"signature": base64.b64encode(signature).decode("ascii")}


def main(argv):
    stop_through_finally()
    form, serial, expected = parse(argv)
    message = read_message() if form == "sign" else None
    try:
        connection, piv = open_piv(serial)
    except ImportError:
        raise Refusal("yubikit is not importable: run this with the Python of YubiKey Manager")
    with connection:
        if form == "public":
            answer, _ = describe(piv)
        else:
            answer = sign(piv, serial, expected, message)
    sys.stdout.write(json.dumps(answer) + "\n")


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except Refusal as refusal:
        sys.stderr.write(f"{refusal}\n")
        sys.exit(1)
    except KeyboardInterrupt:
        sys.stderr.write("stopped\n")
        sys.exit(1)
    except Exception as error:  # noqa: BLE001: one line, the kind and yubikit's own words
        sys.stderr.write(f"{type(error).__name__}: {error}".replace("\n", " ") + "\n")
        sys.exit(1)
