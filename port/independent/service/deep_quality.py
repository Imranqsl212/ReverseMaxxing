# SPDX-License-Identifier: MIT
"""Assess availability of a Deep listing and its C rendering, without a JVM.

A complete rendering does not verify behavior, execution, an inferred prototype
or the identity of a supplier. A thunk with instructions describes a forwarder.
Its implementation belongs to a separate observation.
"""
import re


# Ignore punctuation in comments and literals when recognizing an actual body.
_NONCODE = re.compile(r"""//[^\n]*|/\*.*?(?:\*/|\Z)|"(?:\\.|[^\\"])*(?:"|\Z)|'(?:\\.|[^\\'])*(?:'|\Z)""",
                      re.DOTALL)
_BAD = re.compile(r"/\*\s*WARNING:\s*(?:Control flow encountered bad instruction data|"
                  r"Bad instruction\s*-\s*Truncating control flow here)\b", re.IGNORECASE)
_PLACEHOLDER = re.compile(r"\s*halt_baddata\s*\(\s*\)\s*;\s*")


def _rendering(source, clipped):
    bad = False

    def ignore(match):
        nonlocal bad
        text = match[0]
        if text.startswith("/"):
            bad |= bool(_BAD.match(text))
            return " "
        return "0"

    code = _NONCODE.sub(ignore, source).strip()
    flags = []
    opening, closing = code.find("{"), code.rfind("}")
    if clipped:
        flags.append("pseudocode-limit")
    elif not code:
        flags.append("no-pseudocode")
    elif opening == closing == -1:
        flags.append("prototype-only")
    elif opening < 0 or closing < opening or code.count("{") != code.count("}"):
        flags.append("invalid-pseudocode-body")
    if bad or (0 <= opening < closing and _PLACEHOLDER.fullmatch(code[opening + 1:closing])):
        flags.append("bad-instruction-data")
    return flags


def classify(body):
    """Copy a current or historical row. Repeated calls preserve the initial outcome."""
    status = body.get("engine_status", body.get("status", "error"))
    reason = body.get("engine_reason", body.get("reason", ""))
    limits = list(body.get("evidence_limits") or ())
    flags = []
    if status in ("ok", "partial"):
        if not body.get("instructions"):
            if (body.get("external_slot") is True and body.get("thunk") is True
                    and body.get("instructions") == [] and not body.get("listing_clipped")
                    and "listing-partial" not in limits):
                flags.append("external-placeholder")
            flags.append("no-instruction-listing")
        if body.get("listing_clipped") or "listing-partial" in limits:
            flags.append("listing-partial")
        flags.extend(_rendering(body.get("pseudocode") or "", body.get("clipped", False)))
    result = dict(body, engine_status=status, engine_reason=reason, status=status, reason=reason,
                  quality_flags=flags, evidence_limits=limits)
    for flag in flags:
        if flag not in limits:
            limits.append(flag)
    if flags and status == "ok":
        result.update(status="partial", reason=flags[0])
    return result
