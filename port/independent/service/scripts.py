# SPDX-License-Identifier: MIT
"""A small, bounded interpreter for local arithmetic and text lessons.

An AST describes the lesson. Only data values enter its environments. A call
selects one of the operations below or the body of a lesson function. The
module-looking names in exported pipeline snippets are syntax markers only.
"""

import ast
import binascii
import math
import tokenize
from io import StringIO


LIMIT = 128 * 1024
ITEMS = 8192
STEPS = 50_000
BUDGET = 4 * 1024 * 1024  # cumulative work units, including copies and scans
SCALARS = (str, bytes, bool, int, float, type(None))
NUMERIC = (int, float, bool)
SEQUENCES = (list, range, bytes, str)
BUILTINS = frozenset("print input int float bool str bytes len range list sum min max abs map".split())
MODULES = {"sys", "base64"}
MARKERS = {"bytes.fromhex", "sys.stdout.write", "sys.stdout.buffer.write",
           "base64.b64encode", "base64.b64decode"}
METHODS = {"hex", "strip", "upper", "lower", "encode", "decode", "replace",
           "split", "join", "append"}
NODES = {
    ast.Module, ast.Expr, ast.Assign, ast.AugAssign, ast.If, ast.For, ast.While,
    ast.Break, ast.Continue, ast.Pass, ast.Return, ast.FunctionDef, ast.arguments,
    ast.arg, ast.Import, ast.alias, ast.Name, ast.Load, ast.Store, ast.Constant,
    ast.List, ast.Tuple, ast.Subscript, ast.Slice, ast.Call, ast.Attribute, ast.keyword,
    ast.BinOp, ast.Add, ast.Sub, ast.Mult, ast.Div, ast.FloorDiv, ast.Mod, ast.Pow,
    ast.UnaryOp, ast.UAdd, ast.USub, ast.Not, ast.BoolOp, ast.And, ast.Or,
    ast.Compare, ast.Lt, ast.LtE, ast.Gt, ast.GtE, ast.Eq, ast.NotEq, ast.In, ast.NotIn,
}


class LessonError(Exception):
    pass


def require(condition, message="Неверные аргументы или типы данных."):
    if not condition:
        raise LessonError(message)


def check_length(length, limit=LIMIT):
    require(length <= limit, f"Превышен лимит размера значения ({limit}).")


def parse(source):
    # Bound the parser's own input, including chains of unary operators, before
    # constructing the tree. Formatted strings have their own expression grammar.
    require(source.count("\n") <= 4096, "Слишком много строк.")
    for line in source.split("\n"):
        check_length(len(line), 16_384)
    brackets = indents = operators = 0
    for index, token in enumerate(tokenize.generate_tokens(StringIO(source).readline)):
        require(index < 8192, "Слишком много элементов в программе.")
        kind, text = token.type, token.string
        if kind == tokenize.INDENT:
            indents += 1
        elif kind == tokenize.DEDENT:
            indents -= 1
        elif kind == tokenize.NEWLINE:
            operators = 0
        elif kind == tokenize.NAME:
            check_length(len(text), 64)
            operators += 1
        elif kind == tokenize.NUMBER:
            check_length(len(text), 100)
        elif kind == tokenize.OP:
            operators += 1
            brackets += int(text in "([{") - int(text in ")]}")
        elif kind == tokenize.STRING:
            require(not text[:2].lower().startswith(("f", "rf", "t", "rt")),
                    "Строки с подстановкой не поддерживаются.")
            require("\\N{" not in text, "Используйте символы Unicode напрямую.")
        elif tokenize.tok_name[kind].startswith(("FSTRING", "TSTRING")):
            raise LessonError("Строки с подстановкой не поддерживаются.")
        require(brackets <= 24 and 0 <= indents <= 12 and operators <= 128,
                "Слишком сложное выражение или слишком много вложенных блоков.")
    return ast.parse(source, filename="<lesson>")


def target_ok(node):
    if isinstance(node, ast.Name):
        return node.id not in BUILTINS and node.id not in MODULES
    return (isinstance(node, (ast.Tuple, ast.List)) and
            all(isinstance(item, ast.Name) and target_ok(item) for item in node.elts))


def marker(node):
    parts = []
    while isinstance(node, ast.Attribute) and len(parts) < 3:
        parts.append(node.attr)
        node = node.value
    if isinstance(node, ast.Name):
        name = ".".join([node.id, *reversed(parts)])
        if name in MARKERS:
            return name
    return None


def validate(tree, lesson):
    # Validate even branches that won't be reached. Standalone attributes and
    # function values have no representation in this language.
    names = {node.name for node in tree.body if isinstance(node, ast.FunctionDef)}
    require(not names.intersection(BUILTINS | MODULES), "Имя функции занято.")
    calls = {}
    attributes = set()
    pending = [(tree, 0, False, False)]
    count = 0
    while pending:
        node, depth, function, loop = pending.pop()
        if isinstance(node, (ast.stmt, ast.expr)):
            lesson.line = node.lineno
        count += 1
        require(count <= 4096 and depth <= 32, "Слишком сложная программа.")
        require(type(node) in NODES, "Эта конструкция недоступна в учебном режиме.")
        if isinstance(node, ast.FunctionDef):
            args = node.args
            require(depth == 1 and not (node.decorator_list or node.returns or node.type_params
                    or args.posonlyargs or args.vararg or args.kwarg or args.defaults or args.kwonlyargs),
                    "Допустимы простые функции верхнего уровня с позиционными аргументами.")
            params = {arg.arg for arg in args.args}
            require(len(params) == len(args.args) <= 16 and not params.intersection(BUILTINS | MODULES | names)
                    and not any(arg.annotation for arg in args.args), "Неверные параметры функции.")
            function = True
        elif isinstance(node, ast.Import):
            require(depth == 1 and all(n.name in MODULES and not n.asname for n in node.names),
                    "Импорт модулей недоступен в учебном режиме.")
        elif isinstance(node, ast.Constant):
            require(type(node.value) in SCALARS, "Недопустимое значение.")
        elif isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store):
            require(node.id not in names, "Имя функции занято.")
        elif isinstance(node, ast.Assign):
            require(all(target_ok(t) for t in node.targets), "Присваивайте значения переменным.")
        elif isinstance(node, ast.AugAssign):
            require(isinstance(node.target, ast.Name) and target_ok(node.target))
        elif isinstance(node, ast.For):
            require(target_ok(node.target))
        elif isinstance(node, ast.Tuple):
            require(isinstance(node.ctx, ast.Store), "Для последовательности используйте список.")
        elif isinstance(node, ast.Return):
            require(function, "return допускается только в функции.")
        elif isinstance(node, (ast.Break, ast.Continue)):
            require(loop, "break и continue допускаются только в цикле.")
        elif isinstance(node, ast.Attribute):
            require(node in attributes, "Доступ к атрибутам недоступен.")
        elif isinstance(node, ast.Call):
            target = node.func
            if isinstance(target, ast.Name):
                name = target.id
                require(name in BUILTINS or name in names, "Вызов функции недоступен в учебном режиме.")
            else:
                require(isinstance(target, ast.Attribute), "Неверный вызов функции.")
                name = marker(target)
                if name:
                    while isinstance(target, ast.Attribute):
                        attributes.add(target)
                        target = target.value
                else:
                    require(target.attr in METHODS, "Этот метод недоступен в учебном режиме.")
                    name = "." + target.attr
                    attributes.add(target)
            keys = {item.arg for item in node.keywords}
            allowed = {"sep", "end"} if name == "print" else {"validate"} if name == "base64.b64decode" else set()
            require(len(node.args) <= 32 and len(keys) == len(node.keywords) and keys <= allowed,
                    "Неверные параметры вызова.")
            calls[node] = name
        for child in ast.iter_child_nodes(node):
            inside = loop or (isinstance(node, (ast.For, ast.While)) and child in node.body)
            pending.append((child, depth + 1, function, inside))
    return calls


def weight(value):
    # Lists contain scalars only. Charging payloads on each copy or scan bounds
    # the cost of repeated references to the same long string as well.
    if type(value) is list:
        return 64 + sum(weight(item) for item in value)
    if type(value) in (str, bytes):
        return 64 + len(value) * (4 if type(value) is str else 1)
    if type(value) is range:
        return 64 + 8 * len(value)
    return 64


class Control(Exception):
    """Return, break and continue in validated scopes."""


class Lesson:
    def __init__(self, stdin):
        self.input = StringIO(stdin, newline=None)
        self.output = bytearray()
        self.steps = STEPS
        self.budget = BUDGET
        self.line = 1
        self.depth = 0
        self.globals = self.scope = {}
        self.functions = {}
        self.modules = set()

    def tick(self, line):
        self.line = line
        self.steps -= 1
        require(self.steps >= 0, "Превышен лимит шагов.")

    def pay(self, units):
        self.budget -= units
        require(self.budget >= 0, "Превышен общий лимит обработки данных.")

    def keep(self, value):
        kind = type(value)
        if kind is int:
            check_length(value.bit_length(), 256)
        elif kind is float:
            require(math.isfinite(value), "Число вне допустимого диапазона.")
        elif kind in (bytes, str):
            check_length(len(value))
        elif kind in (list, range):
            check_length(len(value), ITEMS)
            if kind is list:
                require(all(type(item) in SCALARS for item in value), "Вложенные списки не поддерживаются.")
        else:
            require(kind in (bool, type(None)))
        self.pay(weight(value))
        return value

    def assign(self, target, value):
        if isinstance(target, ast.Name):
            self.scope[target.id] = value
        else:
            require(type(value) in SEQUENCES and len(value) == len(target.elts),
                    "Количество значений не совпадает с количеством переменных.")
            for name, item in zip(target.elts, value):
                self.scope[name.id] = item

    def block(self, statements):
        for node in statements:
            self.tick(node.lineno)
            if isinstance(node, ast.Assign):
                value = self.value(node.value)
                for target in node.targets:
                    self.assign(target, value)
            elif isinstance(node, ast.AugAssign):
                left = self.value(node.target)
                result = self.binary(node.op, left, self.value(node.value))
                if type(left) is list:
                    left[:] = result
                    result = left
                self.assign(node.target, result)
            elif isinstance(node, ast.Expr):
                self.value(node.value)
            elif isinstance(node, ast.Import):
                self.modules.update(item.name for item in node.names)
            elif isinstance(node, ast.FunctionDef):
                self.functions[node.name] = node
            elif isinstance(node, ast.If):
                self.block(node.body if self.value(node.test) else node.orelse)
            elif isinstance(node, (ast.For, ast.While)):
                self.loop(node)
            elif isinstance(node, (ast.Break, ast.Continue, ast.Return)):
                result = self.value(node.value) if isinstance(node, ast.Return) and node.value else None
                raise Control(type(node), result)
            else:
                require(isinstance(node, ast.Pass))

    def loop(self, node):
        iterator = None
        if isinstance(node, ast.For):
            seq = self.value(node.iter)
            require(type(seq) in SEQUENCES)
            iterator = iter(seq)
        while True:
            self.tick(node.lineno)
            if iterator is None:
                if not self.value(node.test):
                    break
            else:
                try:
                    item = next(iterator)
                except StopIteration:
                    break
                self.assign(node.target, item)
            try:
                self.block(node.body)
            except Control as signal:
                if signal.args[0] is ast.Break:
                    return
                if signal.args[0] is ast.Return:
                    raise
        self.block(node.orelse)

    def value(self, node):
        self.tick(node.lineno)
        if isinstance(node, ast.Name):
            if node.id in self.scope:
                return self.scope[node.id]
            require(node.id in self.globals, f"Нет значения для «{node.id}».")
            return self.globals[node.id]
        if isinstance(node, ast.Constant):
            return self.keep(node.value)
        if isinstance(node, ast.List):
            return self.keep([self.value(item) for item in node.elts])
        if isinstance(node, ast.Call):
            return self.call(node)
        if isinstance(node, ast.BinOp):
            return self.binary(node.op, self.value(node.left), self.value(node.right))
        if isinstance(node, ast.UnaryOp):
            item = self.value(node.operand)
            if isinstance(node.op, ast.Not):
                return not item
            require(type(item) in NUMERIC)
            return self.keep(-item if isinstance(node.op, ast.USub) else +item)
        if isinstance(node, ast.BoolOp):
            for child in node.values:
                result = self.value(child)
                if bool(result) == isinstance(node.op, ast.Or):
                    break
            return result
        if isinstance(node, ast.Compare):
            left = self.value(node.left)
            for op, child in zip(node.ops, node.comparators):
                right = self.value(child)
                self.pay(weight(left) + weight(right))
                if not compare(op, left, right):
                    return False
                left = right
            return True
        if isinstance(node, ast.Subscript):
            seq = self.value(node.value)
            require(type(seq) in SEQUENCES)
            index = node.slice
            if isinstance(index, ast.Slice):
                items = [self.value(n) if n else None for n in (index.lower, index.upper, index.step)]
                require(all(i is None or type(i) is int for i in items))
                # A slice of a range is materialized to keep its step bounded.
                if type(seq) is range:
                    seq = self.keep(list(seq))
                return self.keep(seq[slice(*items)])
            i = self.value(index)
            require(type(i) is int)
            return seq[i]
        raise LessonError("Выражение недоступно в учебном режиме.")

    def binary(self, op, a, b):
        if isinstance(op, ast.Add) and type(a) in (str, bytes, list):
            require(type(b) is type(a))
            check_length(len(a) + len(b), ITEMS if type(a) is list else LIMIT)
            return self.keep(a + b)
        if isinstance(op, ast.Mult) and (type(a) in (str, bytes, list) or type(b) in (str, bytes, list)):
            if type(b) is int:
                a, b = b, a
            require(type(a) is int and type(b) in (str, bytes, list))
            n = max(0, a) if b else 0
            check_length(n * len(b), ITEMS if type(b) is list else LIMIT)
            return self.keep(b * n)
        require(type(a) in NUMERIC and type(b) in NUMERIC)
        if isinstance(op, ast.Add):
            return self.keep(a + b)
        if isinstance(op, ast.Sub):
            return self.keep(a - b)
        if isinstance(op, ast.Mult):
            return self.keep(a * b)
        if isinstance(op, ast.Div):
            return self.keep(a / b)
        if isinstance(op, ast.FloorDiv):
            return self.keep(a // b)
        if isinstance(op, ast.Mod):
            return self.keep(a % b)
        require(isinstance(op, ast.Pow) and type(b) is int and 0 <= b <= 32,
                "Степень должна быть целым числом от 0 до 32.")
        return self.keep(a ** b)

    def call(self, node):
        name = self.calls[node]
        receiver = self.value(node.func.value) if name.startswith(".") else None
        if name == "map":
            require(len(node.args) == 2 and isinstance(node.args[0], ast.Name)
                    and node.args[0].id in {"int", "str"}, "map поддерживает только int и str.")
            seq = self.value(node.args[1])
            require(type(seq) in SEQUENCES)
            check_length(len(seq), ITEMS)
            self.pay(weight(seq))
            return self.keep([self.convert(node.args[0].id, item) for item in seq])
        args = [self.value(item) for item in node.args]
        options = {item.arg: self.value(item.value) for item in node.keywords}
        self.tick(node.lineno)
        if name in BUILTINS:
            return self.builtin(name, args, options)
        if name.startswith("."):
            return self.method(name, receiver, args)
        if name in MARKERS:
            return self.pipeline(name, args, options)
        require(name in self.functions, f"Сначала определите функцию «{name}».")
        func = self.functions[name]
        require(len(args) == len(func.args.args), "Неверное количество аргументов.")
        require(self.depth < 8, "Превышена глубина вызовов функций.")
        outer = self.scope
        self.scope = {param.arg: arg for param, arg in zip(func.args.args, args)}
        self.depth += 1
        result = None
        try:
            self.block(func.body)
        except Control as signal:
            require(signal.args[0] is ast.Return)
            result = signal.args[1]
        finally:
            self.depth -= 1
            self.scope = outer
        self.line = node.lineno
        return result

    def text(self, value):
        # String representations of bytes and list entries can expand via escapes.
        self.pay(weight(value))
        if type(value) is list:
            estimate = 2 + sum(84 if type(item) not in (str, bytes) else
                               6 + 10 * len(item) for item in value)
            self.pay(estimate)
        result = str(value)
        check_length(len(result))
        return result

    def write(self, data):
        require(len(self.output) + len(data) <= LIMIT, "Вывод превысил 128 КиБ.")
        self.pay(len(data))
        self.output.extend(data)

    def convert(self, name, value):
        if name == "str":
            return self.keep(self.text(value))
        if name == "bool":
            return bool(value)
        if name == "bytes":
            require(type(value) in (list, bytes, range))
            return self.keep(bytes(value))
        require(type(value) in NUMERIC + (str, bytes))
        if type(value) in (str, bytes):
            check_length(len(value), 100)
        return self.keep(int(value) if name == "int" else float(value))

    def builtin(self, name, args, options):
        if name == "print":
            sep = options.get("sep", " ")
            end = options.get("end", "\n")
            require(type(sep) is str and type(end) is str)
            for index, value in enumerate(args):
                if index:
                    self.write(sep.encode())
                self.write(self.text(value).encode())
            self.write(end.encode())
            return None
        if name == "input":
            require(len(args) <= 1)
            if args:
                self.write(self.text(args[0]).encode())
            line = self.input.readline()
            require(line, "Не хватает строк во входных данных.")
            return self.keep(line.removesuffix("\n"))
        if name == "range":
            require(1 <= len(args) <= 3 and all(type(n) is int for n in args))
            return self.keep(range(*args))
        if name in {"min", "max"} and len(args) > 1:
            args = [self.keep(args)]
        if name == "list" and not args:
            return self.keep([])
        require(len(args) == 1, "Ожидается один аргумент.")
        value = args[0]
        if name in {"str", "bool", "int", "float", "bytes"}:
            return self.convert(name, value)
        if name == "abs":
            require(type(value) in NUMERIC)
            return self.keep(abs(value))
        require(type(value) in SEQUENCES)
        if name == "len":
            return len(value)
        check_length(len(value), ITEMS)
        self.pay(weight(value) + len(value))
        if name == "list":
            return self.keep(list(value))
        if name == "sum":
            require(all(type(item) in NUMERIC for item in value))
            return self.keep(sum(value))
        require(name in {"max", "min"} and len(value) > 0)
        return self.keep(min(value) if name == "min" else max(value))

    def method(self, name, value, args):
        if name == ".append":
            require(type(value) is list and len(args) == 1 and type(args[0]) in SCALARS,
                    "В список можно добавить одно простое значение.")
            check_length(len(value) + 1, ITEMS)
            self.pay(weight(args[0]))
            value.append(args[0])
            return None
        kind = type(value)
        require(kind in (bytes, str))
        self.pay(weight(value) + sum(weight(arg) for arg in args))
        if name in {".encode", ".decode"}:
            require(not args or args == ["utf-8"] or args == ["utf8"], "Доступна только кодировка UTF-8.")
            if name == ".encode":
                require(kind is str)
                return self.keep(value.encode())
            require(kind is bytes)
            return self.keep(value.decode())
        if name == ".hex":
            require(kind is bytes and (not args or args == [" "]))
            check_length(max(0, len(value) * 3 - 1) if args else len(value) * 2)
            return self.keep(value.hex(" ") if args else value.hex())
        if name in {".upper", ".lower"}:
            require(not args)
            return self.keep(value.upper() if name == ".upper" else value.lower())
        if name == ".join":
            require(len(args) == 1 and type(args[0]) in (list, str))
            parts = args[0]
            check_length(len(parts), ITEMS)
            require(all(type(part) is kind for part in parts))
            check_length(sum(len(part) for part in parts) + max(len(parts) - 1, 0) * len(value))
            return self.keep(value.join(parts))
        require(all(type(arg) is kind for arg in args))
        if name == ".replace":
            require(len(args) == 2)
            old, new = args
            check_length(len(value) + (len(new) - len(old)) * value.count(old))
            return self.keep(value.replace(old, new))
        require(len(args) <= 1)
        arg = args[0] if args else None
        if name == ".strip":
            if arg is not None:
                check_length(len(arg), 64)
            return self.keep(value.strip(arg))
        require(name == ".split")
        return self.keep(value.split(arg, ITEMS))

    def pipeline(self, name, args, options):
        require(len(args) == 1)
        value = args[0]
        self.pay(weight(value))
        if name == "bytes.fromhex":
            require(type(value) is str)
            return self.keep(bytes.fromhex(value))
        module = name.split(".")[0]
        require(module in self.modules, f"Перед использованием добавьте строку «import {module}».")
        if name == "sys.stdout.write":
            require(type(value) is str)
            self.write(value.encode())
            return len(value)
        require(type(value) is bytes)
        if name == "sys.stdout.buffer.write":
            self.write(value)
            return len(value)
        if name == "base64.b64encode":
            check_length((len(value) + 2) // 3 * 4)
            return self.keep(binascii.b2a_base64(value, newline=False))
        require(name == "base64.b64decode" and options.get("validate") is True,
                "Для чтения Base64 укажите validate=True.")
        return self.keep(binascii.a2b_base64(value, strict_mode=True))


def compare(op, a, b):
    if isinstance(op, ast.Eq):
        return a == b
    if isinstance(op, ast.NotEq):
        return a != b
    if isinstance(op, ast.Lt):
        return a < b
    if isinstance(op, ast.LtE):
        return a <= b
    if isinstance(op, ast.Gt):
        return a > b
    if isinstance(op, ast.GtE):
        return a >= b
    require(isinstance(op, (ast.In, ast.NotIn)) and type(b) in SEQUENCES)
    return (a in b) if isinstance(op, ast.In) else (a not in b)


def run(source, stdin):
    """Interpret one independent lesson, returning just its output and status."""
    lesson = None
    error = ""
    line = None
    try:
        require(type(source) is str and type(stdin) is str, "Ожидается текст.")
        check_length(len(source))
        check_length(len(stdin))
        tree = parse(source.replace("\r\n", "\n").replace("\r", "\n"))
        lesson = Lesson(stdin)
        lesson.calls = validate(tree, lesson)
        lesson.block(tree.body)
    except LessonError as exc:
        error = str(exc)
    except (SyntaxError, tokenize.TokenError) as exc:
        line = exc.lineno if isinstance(exc, SyntaxError) else exc.args[1][0]
        error = "Проверьте синтаксис и отступы."
    except ZeroDivisionError:
        error = "Деление на ноль."
    except IndexError:
        error = "Индекс за пределами последовательности."
    except UnicodeError:
        error = "Неверный текст UTF-8."
    except (ArithmeticError, RecursionError, MemoryError):
        error = "Превышен лимит вычислений."
    except (TypeError, ValueError, binascii.Error):
        error = "Неверный тип или значение данных."
    if lesson:
        line = lesson.line
    if error and line:
        error = f"Строка {line}. {error}"
    output = lesson.output.decode("utf-8", "replace") if lesson else ""
    return {"stdout": output, "stderr": error, "exit_code": int(bool(error))}
