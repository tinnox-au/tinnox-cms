"""Drives yubikey-sign.py with stand-ins for ykman, yubikit and the terminal (yubikey.test.ts).

Run with any Python 3 as `python3 -I yubikey-sign.test-support.py '<scenario JSON>'`. The scenario
describes the YubiKey that is plugged in (its serial, transport, key, how the key was made, its
PIN and the tries left) and what the person types. The helper's own code runs unchanged: its
arguments, its input, the checks before the PIN, the PIN's length, one try only, the touch. Only
the terminal and the library are stand-ins. Prints one line of JSON: what the YubiKey and the
terminal were asked, in order, and the helper's answer or refusal.
"""

import base64
import importlib.util
import io
import json
import os
import sys
import types

scenario = json.loads(sys.argv[1])
events = []


def module(name, **attributes):
    made = types.ModuleType(name)
    made.__dict__.update(attributes)
    sys.modules[name] = made
    return made


class Named:
    def __init__(self, name):
        self.name = name


class InvalidPinError(Exception):
    def __init__(self, attempts_remaining):
        super().__init__(f"Invalid PIN/PUK, {attempts_remaining} remaining")
        self.attempts_remaining = attempts_remaining


class NotSupportedError(Exception):
    pass


class ApduError(Exception):
    def __init__(self, sw):
        super().__init__(f"APDU error: SW=0x{sw:04x}")
        self.sw = sw


class TRANSPORT:
    USB = "USB"
    NFC = "NFC"


class SLOT:
    SIGNATURE = 0x9C


class KEY_TYPE:
    ED25519 = "ED25519"


class PublicKey:
    def __init__(self, raw):
        self.raw = raw

    def public_bytes(self, encoding, form):
        return self.raw


class Metadata:
    def __init__(self):
        self.key_type = Named(scenario.get("keyType", "ED25519"))
        self.generated = scenario.get("generated", True)
        self.pin_policy = Named(scenario.get("pinPolicy", "ALWAYS"))
        self.touch_policy = Named(scenario.get("touchPolicy", "ALWAYS"))
        self.public_key = PublicKey(base64.b64decode(scenario["key"]))


class Connection:
    transport = scenario.get("transport", "USB")

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

    def close(self):
        events.append("close")


class Device:
    def open_connection(self, kind):
        events.append("open")
        return Connection()


class Info:
    serial = scenario.get("serial", 1)


class PivSession:
    def __init__(self, connection):
        self.attempts = scenario.get("attempts", 3)

    def get_slot_metadata(self, slot):
        events.append("metadata")
        return Metadata()

    def get_pin_attempts(self):
        return self.attempts

    def verify_pin(self, pin):
        events.append("verify_pin")
        if pin != scenario.get("pin", "123456"):
            self.attempts -= 1
            raise InvalidPinError(self.attempts)

    def sign(self, slot, key_type, message, hash_algorithm):
        events.append(f"sign {len(message)}")
        if scenario.get("touch", True) is False:
            raise ApduError(0x6982)
        return b"\x07" * 64


class Terminal:
    def write(self, text):
        events.append(f"terminal: {text.strip()}")

    def flush(self):
        pass

    def close(self):
        pass


module("ykman")
module("ykman.device", list_all_devices=lambda kinds: [(Device(), Info())])
module("yubikit")
module(
    "yubikit.core",
    InvalidPinError=InvalidPinError,
    NotSupportedError=NotSupportedError,
    TRANSPORT=TRANSPORT,
)
module("yubikit.core.smartcard", SmartCardConnection=object, ApduError=ApduError)
module("yubikit.piv", PivSession=PivSession, SLOT=SLOT, KEY_TYPE=KEY_TYPE)
module("cryptography")
module("cryptography.hazmat")
module("cryptography.hazmat.primitives")
module(
    "cryptography.hazmat.primitives.serialization",
    Encoding=types.SimpleNamespace(Raw="Raw"),
    PublicFormat=types.SimpleNamespace(Raw="Raw"),
)

here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("yubikey_sign", os.path.join(here, "yubikey-sign.py"))
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)
helper.open_terminal = lambda: Terminal()


def typed(terminal, serial):
    events.append("ask_pin")
    return scenario.get("typed", "123456")


helper.ask_pin = typed

sys.stdin = io.TextIOWrapper(io.BytesIO(scenario.get("message", "").encode("utf-8")))
answer = io.StringIO()
sys.stdout, real_stdout = answer, sys.stdout
result = {}
try:
    helper.main(scenario["argv"])
    result["answer"] = json.loads(answer.getvalue())
except helper.Refusal as refusal:
    result["refusal"] = str(refusal)
sys.stdout = real_stdout
result["events"] = events
print(json.dumps(result))
