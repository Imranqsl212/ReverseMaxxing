"""Function-card help and approved context for opt-in model transports."""
import asyncio
from collections import deque
import hashlib
import json
import os
import re
import sys
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, StrictBool

from .models import Model

KEYCHAIN_SERVICE = "ReverseMaxxing"
OFFLINE = {"provider": "offline", "model": "guide", "endpoint": "На этом Mac"}


class Provider(Model):
    provider: Literal["openai", "anthropic", "gpt", "codex", "ollama", "offline"]
    model: str = Field(min_length=1, max_length=150)
    endpoint: str = Field("", max_length=1024)
    api_key: str | None = Field(None, max_length=8192, repr=False)
    remove_key: StrictBool = False


class ChatRequest(Model):
    # Local identity from the current selection. Never part of a provider prompt.
    selection: str | None = Field(None, pattern=r"^[a-f0-9]{64}$")
    include_structure: StrictBool = False
    include_notes: StrictBool = False
    include_listing: StrictBool = False
    approval_id: str | None = Field(None, pattern=r"^[a-f0-9]{32}$")
    locale: Literal["en", "ru"] = "ru"
    binary_id: str
    address: str
    mode: Literal["MENTOR", "ANALYST", "SPEEDRUN"] = "MENTOR"
    message: str = Field(min_length=1, max_length=12000)
    recipient: dict[str, str]
    consent: StrictBool
    privacy_revision: int | None = Field(default=None, strict=True, ge=0, lt=2**53)


class PrivacyRequest(Model):
    local_only: StrictBool
    revision: int = Field(strict=True, ge=0, lt=2**53-1)
    consent: StrictBool = False


def context(detail):
    result = {k: detail[k] for k in ("address", "name", "annotation") if k in detail}
    if isinstance(result.get("annotation"),dict):
        result["annotation"] = {k:v for k,v in result["annotation"].items()
                                if k in ("address","name","comment","bookmark")}
    fields = {
        "instructions": {"address","mnemonic","text"},
        "operations": {"address","opcode","text"},
        "xrefs": {"from","to","type","name","direction","function_address"},
    }
    for key, limit in (("pseudocode", 24000), ("instructions", 180), ("operations", 180), ("xrefs", 80)):
        if key in detail:
            result[key] = detail[key][:limit]
            if key in fields:
                # New Studio fields never enter the prompt implicitly.
                result[key] = [
                    {k:v for k,v in row.items() if k in fields[key]} if isinstance(row, dict) else row
                    for row in result[key]
                ]
    return result


def approved_context(detail, short=False):
    if short:
        return {"name":detail["name"], "address":detail["address"],
                "pseudocode":detail.get("pseudocode","")[:6000]}
    return context(detail)


def _label(value, limit=100):
    """A single line for a symbol supplied by the reader."""
    if not isinstance(value, str):
        return ""
    clean = re.sub(r"[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]", " ", value)
    return " ".join(clean.split())[:limit]


def structure_summary(detail):
    """Selected function only. Never traverse unrelated symbols or include raw block text."""
    info = detail.get("type_info") or {}
    types = info.get("types") or []
    variables = info.get("variables") or []
    graph = detail.get("cfg") or {}
    blocks, edges = graph.get("nodes", []), graph.get("edges", [])
    outgoing = {}
    for edge in edges:
        outgoing.setdefault(edge.get("source"), set()).add(edge.get("target"))
    result = dict(blocks=len(blocks), edges=len(edges),
                  decisions=sum(len(targets) > 1 for targets in outgoing.values()),
                  signature=[], records=[], partial=bool(info.get("partial")))

    def typename(ref):
        if type(ref) is int and 0 <= ref < len(types):
            return _label(types[ref].get("name"), 64) or "?"
        return "?"

    for var in variables:
        if var.get("role") not in ("return", "parameter"):
            continue
        if len(result["signature"]) == 24:
            result["partial"] = True
            break
        origin = var.get("source")
        result["signature"].append(dict(role=var["role"], name=_label(var.get("name"), 48),
                                        type=typename(var.get("ref")), source=origin if origin in
                                        ("analysis","user","imported","inferred") else "unknown"))
    for item in types:
        if item.get("kind") not in ("struct", "union"):
            continue
        if len(result["records"]) == 4:
            result["partial"] = True
            break
        fields = item.get("members") or []
        result["partial"] |= len(fields) > 8
        result["records"].append(dict(name=_label(item.get("name"), 64), kind=item["kind"],
            debug=item.get("debug") if item.get("debug") in ("DWARF","PDB") else None,
            members=[dict(name=_label(m.get("name"), 48), type=typename(m.get("ref")),
                          offset=m.get("offset") if type(m.get("offset")) is int else None)
                     for m in fields[:8]]))
    return result


def address_of(value):
    """Canonicalise only complete 64-bit addresses, never arbitrary substrings."""
    if isinstance(value, str) and re.fullmatch(r"0[xX][0-9a-fA-F]{1,16}", value):
        return hex(int(value, 16))
    return None


def origin(binary, schema, owner=None):
    """Bind a citation to a library record, not just the bytes shared by several projects."""
    from .evidence import engine_id
    active = engine_id()
    recorded = (binary.get("metadata") or {}).get("analysis_engine")
    current = bool(active and recorded == active and binary["status"] == "ready")
    fields = [binary["project_id"], binary["id"], binary["sha256"], owner, schema,
              binary["status"], recorded, active]
    key = hashlib.sha256(json.dumps(fields, separators=(",", ":")).encode()).hexdigest()
    # Expose only a local comparison key, the selected address and a known engine label.
    return {"key":key, "owner":owner, "engine":active if current else None}


def _short_row(text):
    # A clickable quote must represent the entire row, without invisible
    # direction changes or an ellipsis the reader cannot check in Studio.
    return (isinstance(text, str) and 0 < len(text) <= 320 and text.strip()
            and not re.search(r"[\x00-\x08\x0a-\x1f\x7f\u202a-\u202e\u2066-\u2069]", text))


def _evidence(scope, local=False):
    return {"version":1, "scope":scope, "local":local, "items":[], "unmatched":[], "limits":[]}


def _item(proof, kind, address, **fields):
    item = dict(kind=kind, address=address, **fields)
    if not address or item in proof["items"]:
        return
    if len(proof["items"]) >= 12:
        proof["limited"] = True
        return
    proof["items"].append(item)


def _unmatched(proof, marker):
    # Only normalised numeric markers are ever echoed in this list.
    if marker not in proof["unmatched"]:
        if len(proof["unmatched"]) >= 6:
            proof["limited"] = True
        else:
            proof["unmatched"].append(marker)


def _source(proof, address, rows, number, clipped=False):
    if (not address or number < 1 or number > len(rows) or (clipped and number == len(rows))
            or not _short_row(rows[number-1])):
        return False
    _item(proof, "source", address, line=number, text=rows[number-1])
    return True


def _listing(rows):
    listing, seen = {}, set()
    for row in rows:
        key = address_of(row.get("address")) if isinstance(row,dict) else None
        if not key:
            continue
        if key in seen:
            listing.pop(key, None)
        elif _short_row(row.get("text")):
            listing[key] = row["text"]
        seen.add(key)
    return listing


def _mapped_tokens(detail, rows, listing):
    """Use only Ghidra tokens whose exact UTF-16 positions match this Source row."""
    by_line = {}
    for token in detail.get("line_map", []):
        if not isinstance(token, dict):
            continue
        address = address_of(token.get("address"))
        number, col, end = (token.get(k) for k in ("line", "column", "end_column"))
        if (address not in listing or not all(type(n) is int for n in (number, col, end))
                or not 1 <= number <= len(rows) or not 1 <= col < end <= 641):
            continue
        text = token.get("text")
        row = rows[number-1]
        if not _short_row(row) or not _short_row(text) or token.get("kind") == "comment":
            continue
        raw = row.encode("utf-16-le")
        if 2*(end-1) <= len(raw) and raw[2*(col-1):2*(end-1)] == text.encode("utf-16-le"):
            matches = by_line.setdefault(number, {})
            if matches.setdefault(text, address) != address:
                matches[text] = None
    return {n:{token:addr for token,addr in matches.items() if addr}
            for n,matches in by_line.items()}


def _translator(locale):
    return lambda english, russian: english if locale == "en" else russian


def _reading_notes(detail, proof, locale="ru"):
    """Describe visible Source lines. Do not infer a function's purpose from its name."""
    tr = _translator(locale)
    owner = address_of(detail.get("address"))
    if not owner or detail.get("missing") or not detail.get("pseudocode"):
        return []
    rows = detail["pseudocode"].replace("\r\n","\n").split("\n")
    listing = _listing(detail.get("instructions", []))
    tokens = _mapped_tokens(detail, rows, listing)
    calls, returns = [], []
    for number, mapped in sorted(tokens.items()):
        row = rows[number-1].strip()
        call = re.fullmatch(r"(\w+)\s*=\s*(\w+)\([^;]*\);", row)
        if call and call[2] in mapped and len(calls) < 3:
            calls.append((number, mapped[call[2]], tr(f"Store the result of calling {call[2]} in {call[1]}.", f"В {call[1]} записывается результат вызова {call[2]}.")))
        if "return" not in mapped or not row.startswith("return ") or not row.endswith(";") or returns:
            continue
        expression = row[7:-1].strip()
        binary = re.fullmatch(r"([A-Za-z_]\w*)\s*([+*-])\s*(\w+)", expression)
        combined = re.fullmatch(r"\((\w+)\s*\+\s*(\w+)\)\s*-\s*(\w+)", expression)
        key, note = "return", tr("This line gives the value sent back to the caller.", "Здесь указано возвращаемое значение.")
        if binary and binary[2] in mapped:
            left, key, right = binary.groups()
            constant = None
            if re.fullmatch(r"0x[0-9a-fA-F]{1,8}",right):
                constant = int(right, 16)
                right = f"{int(right,16)} ({right})"
            elif re.fullmatch(r"0|[1-9][0-9]?", right):
                constant = int(right)
            note = {"+":tr(f"Add {right} to {left} and return the result.", f"К {left} прибавляют {right} и возвращают результат."),
                    "-":tr(f"Subtract {right} from {left} and return the result.", f"Из {left} вычитают {right} и возвращают результат."),
                    "*":tr(f"Multiply {left} by {right} and return the result.", f"{left} умножают на {right} и возвращают результат.")}[key]
            if constant is not None and 0 <= constant <= 99:
                sample = 2 if key == "*" else 10
                value = {"+":sample + constant, "-":sample - constant, "*":sample * constant}[key]
                example = f"{sample} {key} {constant} = {value}."
                note += tr(f" Arithmetic example for {left} = {sample} (no code run) · ",
                           f" Пример вычисления при {left} = {sample} без запуска кода · ") + example
        elif combined and "+" in mapped and "-" in mapped:
            key = "-"
            note = tr(f"Add {combined[1]} and {combined[2]}, then subtract {combined[3]} and return the result.", f"Из суммы {combined[1]} и {combined[2]} вычитают {combined[3]} и возвращают результат.")
        returns.append((number, mapped[key], note))
    notes = []
    for number, address, note in sorted(calls + returns):
        if _source(proof, owner, rows, number, detail.get("clipped",False)):
            notes.append(tr(f"Line {number}. {note}", f"Строка {number}. {note}"))
            _item(proof, "asm", owner, instruction=address, text=listing[address], source_line=number)
    return notes


# Consume malformed compound references whole, as in guide.js. A row or
# address nested inside a different function's marker is not a citation.
_FUNCTION_MARKER = re.compile(
    r"\[\s*0[xX][\da-fA-F]+\s*#[^\]\r\n]*\]?|\b0[xX][\da-fA-F]+\s*#(?:\[[^\]\r\n]*\]?|[\w-]*)"
    r"|\[[Ll][^\]\r\n]*\]?|\b0[xX][\da-fA-F]+\b")


def model_result(text, detail, short=False, locale="ru"):
    """Match markers only within the exact, bounded function payload."""
    tr = _translator(locale)
    if not isinstance(text, str) or not text.strip():
        raise RuntimeError("The provider returned an empty answer. Check the model settings.")
    sent = approved_context(detail, short)
    owner = address_of(sent["address"])
    body = sent.get("pseudocode", "")
    rows = body.replace("\r\n","\n").split("\n")
    clipped = detail.get("clipped",False) or len(body)<len(detail.get("pseudocode",""))
    instructions = _listing(sent.get("instructions", []))
    proof = _evidence("function")
    if clipped or not body:
        proof["limits"].append(tr("The model received part of the pseudocode or none of it.", "Модель видела только фрагмент псевдокода или не получила его."))
    if short:
        proof["limits"].append(tr("Ollama received a shorter excerpt. The listing and operations stayed on this Mac.", "У Ollama сокращённый контекст. Листинг и операции не передавались."))
    elif detail.get("listing_clipped") or len(detail.get("instructions",[])) > 180 or len(detail.get("operations",[])) > 180:
        proof["limits"].append(tr("Only the submitted listing rows were checked.", "Сверка ограничена переданными строками листинга."))
    original = text.strip()
    answer = original[:65536]
    if len(answer) != len(original):
        proof["limits"].append(tr("The answer was cut to 65,536 characters. Only the visible part was checked.", "Ответ обрезан до 65 536 символов. Проверена только видимая часть."))
    cited = {}
    for match in _FUNCTION_MARKER.finditer(answer):
        if len(cited) >= 100:
            proof["limited"] = True
            break
        line = re.fullmatch(r"\[L([0-9]{1,6})\]", match[0])
        if line:
            number = int(line[1])
            if not _source(proof, owner, rows, number, clipped):
                _unmatched(proof, "L"+str(number))
            continue
        if match.end()==len(answer) and len(original)>len(answer):
            continue
        address = address_of(match[0])
        if not address or address in cited:
            continue
        if address == owner:
            _item(proof,"function",owner,name=_label(sent.get("name")))
        elif address in instructions:
            _item(proof,"asm",owner,instruction=address,text=instructions[address])
        else:
            _unmatched(proof,address)
        cited[address] = address == owner or address in instructions
    return {
        "answer":answer, "verification":tr("This is a model interpretation. Only addresses and line references were checked against the supplied context.", "Ответ модели — предположение. Сверены только адреса и строки в контексте."),
        "tools":[], "citations":[{"address":k,"in_context":v} for k,v in cited.items()], "evidence":proof,
    }


def program_evidence(reply, deck, parts, include_history, locale="ru"):
    """Ground only the provider's explicit sources in the current request.

    The graph may be larger than the index visible to the model. Previous
    reports and arbitrary hexadecimal constants do not create references.
    """
    tr = _translator(locale)
    proof = _evidence("program")
    proof["history"] = include_history
    index = {key:name for key,name,_ in deck}
    by_address = {row["address"]:row for row in parts}
    proof["limits"].append(tr(f"This part includes {len(index)} indexed names and {sum(bool(p.get('code')) for p in parts)} code excerpts.", f"В этой части запроса имён в индексе · {len(index)}. "
                           f"Фрагментов кода · {sum(bool(p.get('code')) for p in parts)}."))
    if any(part["incomplete"] or part.get("code_offset") for part in parts):
        proof["limits"].append(tr("Some excerpts are incomplete. Only references to the shared portions were checked.", "Есть неполные фрагменты. Проверены только ссылки на переданную часть."))
    if len(reply["answer"].strip()) > 48000:
        proof["limits"].append(tr("The answer was cut to 48,000 characters.", "Ответ обрезан до 48 000 символов."))
    sources = []
    for candidate in reply["sources"][:10]:
        key = address_of(candidate)
        if not key or (key not in index and key not in by_address):
            _unmatched(proof, key or tr("Invalid reference", "Некорректная ссылка"))
        elif key not in sources:
            sources.append(key)
    if len(reply["sources"]) > 10:
        proof["limited"] = True
    for key in sources:
        part = by_address.get(key)
        name = part["name"] if part else index[key]
        kind = "excerpt" if part and part.get("code") else "index"
        fields = {}
        if kind == "excerpt":
            fields = {"offset":part.get("code_offset",0), "length":len(part["code"]),
                      "excerpt_sha256":hashlib.sha256(part["code"].encode()).hexdigest()}
        _item(proof, kind, key, name=_label(name), **fields)
    numbered = {}
    answer = reply["answer"].strip()[:48000]
    for match in re.finditer(r"\[(0[xX][0-9a-fA-F]{1,16})#L([0-9]{1,6})\]",answer):
        key, number = address_of(match[1]), int(match[2])
        part = by_address.get(key)
        if part and key in sources and not part.get("code_offset"):
            if key not in numbered:
                numbered[key] = part["code"].replace("\r\n","\n").split("\n")
            if _source(proof,key,numbered[key],number,part["incomplete"]):
                continue
        _unmatched(proof,key+"#L"+str(number))
    return sources, proof


def _inputs(detail, locale="ru"):
    tr = _translator(locale)
    lines = []
    signature = _label(detail.get("signature"), 320)
    params = detail.get("parameters", detail.get("params"))
    # The original symbol's placeholder signature can say "(void)" even
    # when the decompiler has since recovered one or more parameters.
    if isinstance(params, list) and params:
        lines.append(tr(f"Parameters recovered by the decompiler · {len(params)}", f"Параметры по данным декомпилятора · {len(params)}"))
        for index, row in enumerate(params[:12], 1):
            if isinstance(row, dict):
                name = _label(row.get("name"))
                kind = _label(row.get("type") or row.get("data_type"))
            else:
                name, kind = _label(row), ""
            lines.append(f"{index}. " + " · ".join(filter(None, (name or tr("Unnamed", "Без имени"), kind))))
        if len(params) > 12:
            lines.append(tr("Showing the first 12 parameters.", "Показаны первые 12 параметров."))
    elif signature:
        lines.append(tr("Tentative signature · ", "Предварительная сигнатура · ") + signature)
    else:
        lines.append(tr("The function card has no parameter information.", "В карточке нет описания параметров."))
    lines.append(tr("Parameters describe the inputs. Compare them with the first line in Source.", "Параметры обозначают данные на входе. Сверьте их с первой строкой в Source."))
    return "\n".join(lines)


def _links(detail, locale="ru"):
    tr = _translator(locale)
    lines = []
    for key, title in (("calls", tr("Calls within this file", "Внутренние вызовы")), ("imports", tr("External calls", "Внешние вызовы"))):
        entries = detail.get(key)
        if not isinstance(entries, list):
            lines.append(title + tr(" · no data", " · нет данных"))
            continue
        labels = []
        for entry in entries[:8]:
            if isinstance(entry, dict):
                entry = entry.get("name") or entry.get("address")
            label = _label(entry)
            if label:
                labels.append(label)
        text = tr(f"{title} on this card · {len(entries)}", f"{title} в карточке · {len(entries)}")
        if labels:
            text += " (" + ", ".join(labels) + (", …" if len(entries)>8 else "") + ")"
        lines.append(text)
    if detail.get("imports"):
        lines.append(tr("External calls use code outside this file, such as a library.", "Внешние вызовы обращаются к коду за пределами этого файла, например к библиотеке."))
    if detail.get("calls"):
        lines.append(tr("Open Graph in Studio. Pick a name from the call list to visit a related function.", "Откройте Graph в Studio. Выберите имя в списке вызовов, чтобы перейти к связанной функции."))
    else:
        lines.append(tr("The card has no links to other functions in this file. Continue reading in Source.", "В карточке нет ссылок на другие функции этого файла. Продолжите чтение в Source."))
    return "\n".join(lines)


def offline_help(config, request, detail):
    """Render a factual reference card without interpreting free-form requests."""
    tr = _translator(request.locale)
    if config != OFFLINE or request.recipient != OFFLINE or not request.consent or not request.message.strip():
        raise ValueError(tr("Confirm your choice of local help.", "Подтвердите выбор локальной справки."))
    address = address_of(detail.get("address"))
    if not address or address != address_of(request.address):
        raise ValueError(tr("Check the address of the selected function.", "Проверьте адрес выбранной функции."))
    name = _label(detail.get("name")) or tr("Unnamed", "Без имени")
    proof = _evidence("function", local=True)
    _item(proof,"function",address,name=name)
    intro = [tr("Local guide · no AI", "Локальная справка · без ИИ"), tr(f"Function “{name}” · {address}", f"Функция «{name}» · {address}")]
    note = detail.get("annotation")
    if isinstance(note, dict) and (alias := _label(note.get("name"))) and alias != name:
        intro.append(tr("Project label · ", "Метка в проекте · ") + alias)
    size = detail.get("size")
    if type(size) is int and size >= 0:
        intro.append(tr(f"Function size · {size} B", f"Размер тела функции · {size} Б"))
    parts = ["\n".join(intro)]
    if request.message == tr("Types and decisions", "Типы и ветвления"):
        info = structure_summary(detail)
        parts.append(tr("Blocks / edges / decision points", "Блоки / переходы / ветвления") +
                     f" · {info['blocks']} / {info['edges']} / {info['decisions']}" if info["blocks"]
                     else tr("No block graph available.", "Граф блоков недоступен."))
        for value in info["signature"]:
            role = tr("Return", "Результат") if value["role"] == "return" else tr("Parameter", "Параметр")
            origin = {"imported":"импорт", "user":"пользователь", "analysis":"анализ", "inferred":"гипотеза"}
            parts.append(f"{role} · {value['type']} {value['name']} · " +
                         tr(value["source"],origin.get(value["source"],"неизвестно")))
        for row in info["records"]:
            parts.append(f"{row['kind']} {row['name']} · " + (row["debug"] or tr("unknown origin","источник неизвестен")) +
                         "".join(f"\n+{m['offset']}  {m['type']} {m['name']}" for m in row["members"]))
        if not info["signature"] or info["partial"]:
            parts.append(tr("Type information is incomplete.", "Данные о типах неполны."))
    if request.message not in (tr("What functions does it call?", "Какие функции она вызывает?"), tr("What inputs does it take?", "Какие данные она принимает?")):
        notes = _reading_notes(detail, proof, request.locale)
        if notes:
            parts.append(tr("What the pseudocode shows\n", "Что видно в псевдокоде\n") + "\n".join(notes))
        else:
            proof["limits"].append(tr("No call or return lines could be matched unambiguously.", "Нет однозначно сопоставленных строк вызова или возврата."))
    if request.message != tr("What functions does it call?", "Какие функции она вызывает?"):
        parts.append(_inputs(detail, request.locale))
    if request.message != tr("What inputs does it take?", "Какие данные она принимает?"):
        parts.append(_links(detail, request.locale))
    parts.append(tr("Names, types and links were reconstructed from the file. Some may be missing.", "Имена, типы и связи восстановлены по файлу. Они могут быть неполными."))
    if detail.get("clipped") or detail.get("listing_clipped") or detail.get("missing"):
        proof["limits"].append(tr("The pseudocode or listing is incomplete. A missing line cannot rule out an operation.", "Псевдокод или листинг неполон. Отсутствие строки не означает отсутствие действия."))
    return {
        "answer": "\n\n".join(parts),
        "verification": tr("Local help from the function card. No AI or external requests.", "Локальная справка по карточке функции. Без ИИ и внешних запросов."),
        "tools": [],
        "citations": [{"address": address, "in_context": True}],
        "evidence": proof,
    }


async def program_help(graph, kind, message, focus, progress, locale="ru"):
    """Describe only the existing file index. No code bodies or model history."""
    tr = _translator(locale)
    nodes = {item["address"]:item for item in graph["nodes"]}
    if not nodes:
        raise ValueError(tr("There are no functions in the index yet.", "В индексе нет функций для справки."))
    if any(not key or address_of(key) != key for key in nodes) or len(nodes) != len(graph["nodes"]):
        raise ValueError(tr("The index contains invalid or duplicate addresses.", "В индексе есть некорректные или повторяющиеся адреса."))
    if focus is not None:
        focus = address_of(focus)
        if focus not in nodes:
            raise ValueError(tr("The selected function does not belong to this file.", "Выбранная функция не относится к этому файлу."))
    order = list(nodes)
    total = len(nodes)
    parents = {key:[] for key in order}
    links = 0
    imports = set()
    query = message.strip().casefold()
    exact, similar = [], []
    for i, (key, item) in enumerate(nodes.items()):
        if i % 128 == 0:
            progress(tr("Checking links", "Проверяю связи"),i,total)
            await asyncio.sleep(0)
        imports.update(item.get("imports", ()))
        for target in item.get("calls", ()):
            if target in parents:
                parents[target].append(key)
                links += 1
        if kind == "ask":
            symbol = item["name"].casefold()
            if query in (key.casefold(), symbol, symbol.lstrip("_")):
                exact.append(key)
            elif query in symbol:
                similar.append(key)

    entry = graph.get("entrypoint")
    main = next((k for k in order if re.fullmatch(r"_*(w?main|w?winmain|dllmain)",nodes[k]["name"],re.I)),None)
    start = entry if entry in nodes else main or order[0]
    selected = focus if focus in nodes else main or start
    candidates = exact or similar
    if kind == "ask" and candidates:
        selected = focus if focus in candidates else candidates[0]
    refs = []
    proof = _evidence("program", local=True)
    proof["limits"].append(tr("The graph shows possible calls. It does not establish the order of execution.", "Граф показывает возможные вызовы. Порядок выполнения по нему не проверяется."))

    def ref(key):
        # Only graph keys, never addresses typed by the user, become links.
        if key not in refs and len(refs)<12:
            refs.append(key)
        name = _label(nodes[key]["name"],70) or tr("Unnamed", "Без имени")
        return f"{name} ({key})"

    lines = [tr("Local guide · no AI", "Локальная справка · без ИИ"),
             tr(f"Functions in the graph · {total}. Direct links · {links}.", f"Функций в графе · {total}. Прямых связей · {links}.")]
    if graph.get("warning"):
        lines.append(tr(f"Functions with incomplete call data · {graph['warning']}.", f"Функций с неполными сведениями о вызовах · {graph['warning']}."))
        proof["limits"].append(tr("The index has functions with incomplete call data.", "В индексе есть функции с неполными сведениями о вызовах."))
    if kind=="ask" and not candidates:
        lines.append(tr("No matching name or address in the index. Enter part of a name or an address from the function list.", "В индексе нет такого имени или адреса. Введите часть имени или адрес из списка функций."))
    else:
        if kind!="ask":
            label = tr("Entry point", "Точка входа") if entry in nodes else tr("Where to start reading", "С чего начать чтение")
            lines.append(f"{label} · {ref(start)}")
        if kind=="ask" and len(candidates)>1:
            lines.append(tr(f"Matches · {len(candidates)}. Showing one function.", f"Совпадений · {len(candidates)}. Показана одна функция."))
        node = nodes[selected]
        lines.append(tr("\nSelected function · ", "\nВыбранная функция · ") + ref(selected))
        _item(proof, "index", selected, name=_label(node["name"]))
        outgoing = [k for k in node["calls"] if k in nodes]
        for label, keys in ((tr("Called by", "Её вызывают"),parents[selected]),(tr("Calls", "Она вызывает"),outgoing)):
            sample = ", ".join(ref(key) for key in keys[:3])
            lines.append(f"{label} · {len(keys)}" + (" · " + sample if sample else ""))
        for a,b in [(k,selected) for k in parents[selected][:3]] + [(selected,k) for k in outgoing[:3]]:
            _item(proof, "edge", a, target=b, name=_label(nodes[a]["name"]), target_name=_label(nodes[b]["name"]))
        if node["imports"]:
            lines.append(tr("External calls · ", "Внешние вызовы · ") + ", ".join(_label(s,50) for s in node["imports"][:5]))
        if kind=="ask" and len(candidates)>1:
            lines.append(tr("Other matches · ", "Другие совпадения · ") + ", ".join(ref(k) for k in candidates[:5] if k!=selected))
        if kind=="full":
            queue = deque([start])
            reachable = {start}
            visited = 0
            while queue:
                key = queue.popleft()
                if visited % 128 == 0:
                    progress(tr("Checking paths in the graph", "Сверяю пути по графу"),visited,total)
                    await asyncio.sleep(0)
                visited += 1
                for other in nodes[key]["calls"]:
                    if other in nodes and other not in reachable:
                        reachable.add(other)
                        queue.append(other)
            lines.append(tr(f"\nFrom {ref(start)} you can reach {visited} of {total} functions by following the recorded links, including the starting point.", f"\nПо записанным связям из {ref(start)} достижимо функций · {visited} из {total}, включая начало."))
            lines.append(tr(f"Distinct external call names in the graph · {len(imports)}.", f"Различных имён внешних вызовов во всём графе · {len(imports)}."))
            hubs = sorted((key for key in order if parents[key]),key=lambda k:-len(parents[k]))
            if hubs:
                lines.append(tr("Most incoming links · ", "Больше всего входящих связей у ") +
                             ", ".join(f"{ref(key)} · {len(parents[key])}" for key in hubs[:3]) + ".")
        lines.append(tr("Select an address to open the function in Studio. The graph shows possible calls and cannot establish their order.", "Нажмите адрес, чтобы открыть функцию в Studio. Граф показывает возможные вызовы и не определяет порядок выполнения."))
    progress(tr("Saving guide", "Сохраняю справку"),total,total)
    await asyncio.sleep(0)
    return "\n".join(lines), refs, {"indexed":total,"links":links,"in_turn":0,"local":True,"evidence":proof}


class _SessionKeys:
    """Desktop browser host keeps keys in memory only until the process exits."""
    def __init__(self):
        self.keys = {}

    def get_password(self, service, account):
        return self.keys.get((service, account))

    def set_password(self, service, account, value):
        self.keys[service, account] = value

    def delete_password(self, service, account):
        self.keys.pop((service, account), None)


_session_keys = _SessionKeys()


def vault():
    if sys.platform != "darwin" or os.environ.get("RMX_BROWSER_STUDIO") == "1":
        return _session_keys
    from keyring.backends.macOS import Keyring
    return Keyring()


def key_id(config):
    # Bind each Keychain account to a provider, origin and path.
    binding = config["provider"] + "\n" + config["endpoint"]
    return "studio-" + hashlib.sha256(binding.encode()).hexdigest()


def destination(url):
    parts = urlsplit(url)
    if (not parts.hostname or parts.username is not None or parts.password is not None or
            parts.query or parts.fragment or any(c.isspace() or c == "\\" for c in url)):
        raise ValueError("Check the provider URL")
    if parts.scheme != "https" and not (parts.scheme == "http" and parts.hostname in ("127.0.0.1", "localhost", "::1")):
        raise ValueError("Use HTTPS or a local server")
    return url.rstrip("/")


def configure(store, request):
    from . import mac_ai
    if request.provider == "offline":
        if (request.api_key or request.remove_key or request.model != OFFLINE["model"]
                or request.endpoint not in ("", OFFLINE["endpoint"])):
            raise ValueError("Для локальной справки нужны стандартные настройки без ключа.")
        options = OFFLINE.copy()
        # Saving the effective offline choice while locked must not replace
        # an existing, temporarily inactive provider or its Keychain binding.
        if not mac_ai.local_only(store):
            store.save_setting("copilot", options)
        return options
    mac_ai.require_models(store)
    if request.api_key and request.remove_key:
        raise ValueError("Choose one Keychain action")
    options = dict(provider=request.provider, model=request.model, endpoint=destination(request.endpoint))
    if request.api_key or request.remove_key:
        entry = vault()
        account = key_id(options)
        if request.api_key:
            entry.set_password(KEYCHAIN_SERVICE, account, request.api_key)
        elif entry.get_password(KEYCHAIN_SERVICE, account) is not None:
            entry.delete_password(KEYCHAIN_SERVICE, account)
    store.save_setting("copilot", options)
    return options


async def ask(config, key, request, detail, compute=None, transport=None):
    if config.get("provider") == "offline":
        return offline_help(config, request, detail)
    from .mac_ai import check_request, question, result
    check_request(config["provider"])
    if (config["provider"] not in ("openai", "anthropic") or not request.consent
            or request.recipient != config or not request.message.strip()):
        raise ValueError("Проверьте получателя и контекст запроса.")
    system, prompt = question(detail, request)
    anthropic = config["provider"] == "anthropic"
    endpoint = destination(config["endpoint"])
    body = {"model": config["model"], "messages": [{"role": "user", "content": prompt}]}
    headers = {}
    if anthropic:
        headers = {"anthropic-version": "2023-06-01", "x-api-key": key}
        body.update(system=system, max_tokens=3500)
    else:
        if key:
            headers["Authorization"] = "Bearer " + key
        body["messages"].insert(0, {"role": "system", "content": system})
    url = endpoint + ("/messages" if anthropic else "/chat/completions")
    import httpx
    async with httpx.AsyncClient(trust_env=False, timeout=125, follow_redirects=False, transport=transport) as client:
        check_request(config["provider"])
        response = await client.post(url, json=body, headers=headers)
        response.raise_for_status()
        answer = response.json()
    if anthropic:
        text = "\n".join(item["text"] for item in answer["content"] if item["type"] == "text")
    else:
        text = answer["choices"][0]["message"]["content"]
    return result(text, detail, locale=request.locale)
