# SPDX-License-Identifier: MIT
"""Markdown teaching handout from checked references. Never read a transcript."""
import hashlib
import json
from pathlib import Path

# Only original, packaged lessons may contribute source text. The match uses
# program bytes, never the name attached to a library entry.
SAMPLES = (
    ("tickets","tickets.c","Museum tickets","Билеты в музей"),
    ("callers","callers.c","Callers","Вызовы"),
    ("byte-map","byte_map.c","Byte map","Карта байтов"),
    ("add35-arm64","demo.c","Mac arithmetic","Арифметика на Mac"),
    ("add35-x86_64","demo.c","Mac arithmetic","Арифметика на Mac"),
    ("receipt.exe","receipt.c","Receipt","Чек"),
)
EXAMPLES = Path(__file__).resolve().parents[1] / "examples"


def sample_source(digest, english):
    try:
        inventory = EXAMPLES.parent / "DEPENDENCIES.json"
        if inventory.is_symlink() or inventory.stat().st_size > 8_000_000 or EXAMPLES.is_symlink():
            return None
        catalog = json.loads(inventory.read_bytes())["files"]
        if not isinstance(catalog, dict):
            return None
        def asset(relative,limit):
            path = EXAMPLES.parent / relative
            if path.is_symlink() or not path.is_file() or path.stat().st_size > limit:
                raise ValueError("Unavailable lesson asset")
            data = path.read_bytes()
            if hashlib.sha256(data).hexdigest() != catalog[relative]["sha256"]:
                raise ValueError("Lesson asset changed")
            return data
        license_text = asset("LICENSE",8192).decode("utf-8").rstrip()
    except (OSError,ValueError,KeyError,TypeError):
        return None
    for program, source, en, ru in SAMPLES:
        try:
            if catalog["examples/"+program]["sha256"] != digest:
                continue
            asset("examples/"+program,2_000_000)
            code = asset("examples/"+source,64000).decode("utf-8")
            return (en if english else ru, source, code, license_text)
        except (OSError,ValueError,KeyError,TypeError):
            continue
    return None


def handout(digest, items, locale):
    """Write only controlled vocabulary, canonical addresses and line numbers."""
    en = locale == "en"
    def tr(a, b):
        return a if en else b
    sample = sample_source(digest, en)
    title = tr("Check the evidence","Сверка ссылок")
    out = ["# ReverseMaxxing · " + title, ""]
    if sample:
        out.extend(["## " + sample[0], "",
                    tr("Reopen the same example in Studio. Locate the function by address and compare Source with the original C below.",
                       "Откройте этот пример в Studio. Найдите функцию по адресу и сопоставьте Source с исходным кодом C ниже."),""])
    else:
        out.extend([tr("Use your local copy of the program in Studio. The addresses below refer to its saved analysis.",
                       "Откройте локальную копию программы в Studio. Адреса ниже относятся к её сохранённому анализу."),""])
    out.extend([tr("The stored file and each reference were checked at export. A matching line cannot establish the meaning of the program on its own.",
                   "При экспорте проверены сохранённый файл и каждая ссылка. Совпадение строки само по себе не объясняет поведение программы."), "",
                tr("| # | Function | View | What to find |", "| № | Функция | Раздел | Что найти |"),
                "| --- | --- | --- | --- |"])
    for i,item in enumerate(items,1):
        if item.kind == "edge":
            view,task="Graph",tr("Recorded call to ","Связь с функцией ") + "`"+item.target+"`"
        elif item.kind == "source":
            view,task="Source",tr("Pseudocode line ","Строка псевдокода ") + str(item.line)
        elif item.kind == "asm":
            view,task="ASM",tr("Instruction at ","Инструкция по адресу ") + "`"+item.instruction+"`"
            if item.source_line:
                task += tr(" linked to line "," со ссылкой на строку ") + str(item.source_line)
        elif item.kind == "excerpt":
            view,task="Source",tr("Reviewed excerpt, characters ","Проверенный фрагмент, символы ") + str(item.offset+1) + "–" + str(item.offset+item.length)
        elif item.kind == "index":
            view,task="Map",tr("Function in the index","Функция в индексе")
        else:
            view,task="Info",tr("Function summary","Карточка функции")
        out.append(f"| {i} | `{item.address}` | {view} | {task} |")
    out += ["", "## " + tr("Your reading notes","Ваши выводы"), "",
        tr("1. Pick a row. What can you observe directly? Write its number beside your answer.",
           "1. Выберите строку. Что можно наблюдать напрямую? Запишите номер рядом с ответом."),
        tr("2. Explain the operation in your own words. Which other row could confirm it?",
           "2. Объясните действие своими словами. Какая ещё строка могла бы подтвердить ответ?"),
        tr("3. What remains uncertain? Describe one input that might change the result.",
           "3. Что остаётся неизвестным? Приведите пример входных данных, которые могут изменить результат."), ""]
    if sample:
        _, name, source, license_text = sample
        out += ["## " + tr("Original teaching source","Исходный код урока") + " · " + name,
                "", "```c",source.rstrip(),"```","",
                tr("Teaching source © 2026 Imransql212 · MIT. See the included license.",
                   "Исходный код урока © 2026 Imransql212 · MIT. См. текст лицензии."), ""]
        out += ["```text", license_text, "```",""]
    out += ["---","",tr("No original binary, private source, names from the library, notes or messages are included.",
                         "Исходный бинарный файл, личный код, имена из библиотеки, заметки и переписка не включены."),""]
    return "\n".join(out)
