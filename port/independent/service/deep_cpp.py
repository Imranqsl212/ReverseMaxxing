# SPDX-License-Identifier: MIT
"""Read a conservative subset of Itanium nested name prefixes for navigation.

See the Itanium C++ ABI, external names, nested names and constructors.
https://itanium-cxx-abi.github.io/cxx-abi/abi.html#mangling
A qualified component alone cannot distinguish a class from a namespace.
The engine spelling, scope, overload identity and type remain untouched.
"""
import re

_PREFIX = re.compile(r"_{1,2}ZN(r?)(V?)(K?)([RO]?)")
_LENGTH = re.compile(r"[1-9][0-9]{0,2}")
_NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
_NUMBER = re.compile(r"Li(n?)(0|[1-9][0-9]{0,9})E")
_SPECIAL = {"C1": "constructor", "C2": "constructor", "C3": "constructor",
            "D0": "destructor", "D1": "destructor", "D2": "destructor"}
_QUALIFIERS = {"r": "restrict", "V": "volatile", "K": "const", "R": "&", "O": "&&"}


def _arguments(name, at):
    # Only literal int arguments. Leave all other template syntax untouched.
    args = []
    for _ in range(8):
        match = _NUMBER.match(name, at)
        if not match or (match[1] and match[2] == "0"):
            return None
        value = int(match[2]) * (-1 if match[1] else 1)
        if not -(2**31) <= value < 2**31:
            return None
        args.append(str(value))
        at = match.end()
        if name.startswith("E", at):
            return "<" + ", ".join(args) + ">", at + 1
    return None


def observe(name):
    """Return no suggestion if the qualified name prefix cannot be read in full."""
    if not isinstance(name, str) or not 8 <= len(name) <= 1024:
        return {}
    match = _PREFIX.match(name)
    if not match or not re.fullmatch(r"[A-Za-z0-9_]+", name):
        return {}
    at = match.end()
    qualifiers = [_QUALIFIERS[item] for item in match.groups() if item]
    kind = "member function" if qualifiers else "qualified name"
    parts = []
    while len(parts) < 16 and not name.startswith("E", at):
        special = _SPECIAL.get(name[at:at+2])
        if special:
            if qualifiers or not parts or not name.startswith("E", at+2):
                return {}
            kind = special
            parts.append(("~" if kind == "destructor" else "") + parts[-1].split("<", 1)[0])
            at += 2
            break
        size = _LENGTH.match(name, at)
        if not size:
            return {}
        at = size.end() + int(size[0])
        part = name[size.end():at]
        if at >= len(name) or not _NAME.fullmatch(part):
            return {}
        if name.startswith("I", at):
            template = _arguments(name, at+1)
            if not template:
                return {}
            suffix, at = template
            part += suffix
        parts.append(part)
    if len(parts) < 2 or not name.startswith("E", at) or at + 1 >= len(name):
        return {}
    limits = ["The parameter encoding is not decoded. The original symbol distinguishes overloads."]
    if kind == "qualified name":
        limits.append("The scope may name a class or namespace. Membership and inheritance are unknown.")
    return dict(display_name="::".join(parts), raw_name=name, symbol_evidence=dict(
        origin="Itanium C++ ABI nested name", qualification="::".join(parts[:-1]),
        kind=kind, qualifiers=qualifiers, limits=limits))


def display(name):
    return observe(name).get("display_name", name)
