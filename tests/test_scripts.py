# SPDX-License-Identifier: MIT
"""Offline tests for the editor's small lesson language, with synthetic input only."""
import ast
import json
from pathlib import Path
import re
import sys
from textwrap import dedent
import unittest
from unittest.mock import patch


INDEPENDENT = Path(__file__).resolve().parents[1] / "port" / "independent"
with patch.object(sys, "path", [str(INDEPENDENT), *sys.path]):
    from service import scripts


class Lessons(unittest.TestCase):
    def expect(self, source, output, stdin=""):
        self.assertEqual(scripts.run(dedent(source), stdin),
                         {"stdout": output, "stderr": "", "exit_code": 0})

    def rejected(self, source, stdin="", stdout=""):
        result = scripts.run(source, stdin)
        self.assertEqual(result["exit_code"], 1)
        self.assertEqual(result["stdout"], stdout)
        self.assertTrue(result["stderr"])
        self.assertNotIn("Traceback", result["stderr"])
        self.assertNotIn(str(INDEPENDENT), result["stderr"])
        return result["stderr"]

    def test_actual_ticket_lesson_on_both_sides_of_discount(self):
        editor = (INDEPENDENT / "web" / "editor.js").read_text("utf8")
        lesson = re.search(r"^const ticketPrograms=(.*)$", editor, re.MULTILINE)
        self.assertIsNotNone(lesson)
        programs = json.loads(lesson[1])
        self.assertEqual(len(programs), 2)
        for source, title in zip(programs, ("Museum tickets", "Билеты в музей"), strict=True):
            with self.subTest(language=title):
                self.assertIn(title, source.splitlines()[0])
                self.expect(source, "850\n", "2\n3\n")
                self.expect(source, "900\n", "2\r\n2")

    def test_input_prompts_and_text(self):
        self.expect("""
            city = input('Город? ').strip().upper()
            print('Привет', city, sep=', ', end='! ')
            print('чай'.encode().decode(), len(city))
        """, "Город? Привет, ОШ! чай 2\n", " Ош \n")
        self.expect("print(input())", "\n", "\n")
        self.rejected("input('Имя? ')", stdout="Имя? ")

    def test_control_flow_and_functions(self):
        self.expect("""
            price = 5
            def cost(n):
                total = 0
                while n > 0:
                    total += price
                    n -= 1
                return total
            values = []
            for i in range(10):
                if i == 0:
                    continue
                if i > 3:
                    break
                values.append(cost(i))
            print(values, sum(values), min(values), max(values))
            print(values[-2], values[1:], list(range(3)))
        """, "[5, 10, 15] 30 5 15\n10 [10, 15] [0, 1, 2]\n")

    def test_arithmetic_short_circuit_and_comparison(self):
        self.expect("""
            a, b = map(int, input().split())
            if 0 < a <= b and b != 0 and not a == b:
                print(a + b, b - a, b / a, b // a, b % a, a ** 2, abs(-a))
            print(False and (1/0), True or (1/0))
            print('в' in 'привет', a not in [0, 1], float('1.25') + 1)
        """, "9 5 3.5 3 1 4 2\nFalse True\nTrue True 2.25\n", "2 7\n")

    def test_pipeline_literal_trim_slice_and_text(self):
        self.expect(r'''
            import sys

            data = bytes.fromhex("204865"
                "6c6c6f0d0a")
            data = data.strip(b" \t\r\n")
            data = data.replace(bytes.fromhex("48"), bytes.fromhex("68"))
            data = data[1:4]
            data *= 2
            data.decode("utf-8")
            data = data.hex(" ").upper().encode()
            sys.stdout.buffer.write(data)
        ''', "65 6C 6C 65 6C 6C")

    def test_pipeline_decimal_hex_and_base64_round_trips(self):
        self.expect(r'''
            import sys
            import base64
            data = bytes.fromhex(b"".join(b"41 42 43".split()).decode())
            data = " ".join(map(str, data)).encode()
            data = bytes(map(int, data.replace(b",", b" ").split()))
            data = base64.b64encode(data)
            sys.stdout.buffer.write(data)
            sys.stdout.write("\n")
            data = base64.b64decode(b"".join(data.split()), validate=True)
            sys.stdout.buffer.write(data)
        ''', "QUJD\nABC")
        self.expect('import sys\nsys.stdout.buffer.write(bytes.fromhex("ff"))', "\ufffd")
        self.rejected('import base64\nbase64.b64decode(b"??", validate=True)')

    def test_pipeline_byte_groups(self):
        self.expect("""
            import sys
            data = bytes.fromhex("41424344")
            chunks = []
            for i in range(0, len(data), 2):
                chunks.append(data[i:i+2][::-1])
            data = b"".join(chunks)
            sys.stdout.buffer.write(data)
        """, "BADC")

    def test_programs_are_independent(self):
        self.expect('import sys\nn = 9\nprint(n)', "9\n")
        self.rejected("print(n)")
        self.rejected('sys.stdout.write("hi")')
        self.expect("print(1)", "1\n")

    def test_structured_runtime_and_parse_errors(self):
        self.assertIn("2", self.rejected("print(1)\nprint(2 / 0)", stdout="1\n"))
        self.assertIn("Строка 2.", self.rejected("def f(x):\n    return 3/x\nprint(f(0))"))
        self.assertIn("Строка 2.", self.rejected("print(1)\nunknown()"))
        self.assertIn("2", self.rejected("pass\nif : pass"))
        for source in ("print('oops'", "if True:\n", "print(1e900)", "print(1j)",
                       "print([1][2])", "print(1 + 'a')", "print(bytes.fromhex('Z'))",
                       "print('abc'[::0])", 'print(int("chair"))', "input()", "\x00"):
            with self.subTest(source=source):
                self.rejected(source)

    def test_unsupported_syntax_before_first_statement(self):
        for extra in (
            "import math", "import sys as s", "from sys import stdout", "sys.stdout",
            "number.real", "unknown()", 'print("x".center(4))', "if False:\n    unknown()",
            "class Box: pass", "def f(a=2): return a", "f = lambda a: a", "@f\ndef f(): pass",
            "for i in range(1):\n    def f(): pass", "break", "continue", "return",
            "numbers = [n for n in range(3)]", "items = {}", 'print(f"{1}")',
            "print(*[1])", 'print("x", file=1)', "x[0] = 1", "int = 4", "def f(): pass\nf = 1",
        ):
            with self.subTest(extra=extra):
                self.rejected("print(1)\n" + extra)

    def test_only_fixed_lesson_operations(self):
        for source in (
            "x = sys", "x = print", "x = [[1]]", "a = []\na.append(a)", "bytes(9)",
            'print("x".encode("ascii"))', 'print("%s" % 1)', "list(map(abs, [1]))",
            'import base64\nbase64.b64decode(b"QUJD")', "import sys\nsys.stdout.buffer.write(123)",
        ):
            with self.subTest(source=source):
                self.rejected(source)

    def test_bounded_parsing_before_tree_construction(self):
        with patch.object(scripts.ast, "parse", side_effect=AssertionError("Parser should not run")):
            for source in ("x" * (scripts.LIMIT + 1), "1" * 120, "(" * 80 + "1" + ")" * 80,
                           "not " * 300 + "True", "1 + " * 200 + "1", "pass\n" * 4100):
                self.rejected(source)
            self.rejected("print(1)", "a" * (scripts.LIMIT + 1))
        self.rejected("a = 1\n" * 1200)  # bounded lexical input, too many tree nodes
        self.rejected("x = " + "1+" * 45 + "1")

    def test_bounded_values_bulk_operations_and_output(self):
        for source in (
            'x = "a" * 131073', 'x = b"x" * (10 ** 20)', "items = [1] * 9000",
            's = "A" * 1000\nx = s.replace("A", s)', 's = "A" * 1000\nx = s.join([""] * 500)',
            'print("🌷" * 33000)', "range(100000)", "x = 2 ** 100", "x = (10 ** 25) ** 10",
            'x = ["a" * 10000] * 1000', 'x = " " * 12000\nx = x.split(" ")',
        ):
            with self.subTest(source=source):
                self.rejected(source)
        self.expect('print("x" * 131072, end="")', "x" * 131072)
        self.rejected('print("x" * 131072, end="")\nprint(1)', stdout="x" * 131072)

    def test_shared_work_limits_for_loops_and_calls(self):
        self.assertIn("шаг", self.rejected("while True: pass"))
        self.assertIn("глубин", self.rejected("def f(): return f()\nf()"))
        self.assertIn("общий", self.rejected('for i in range(500): s = "x" * 10000'))
        self.assertIn("общий", self.rejected("x = list(range(4000))\nfor i in range(100): sum(x)"))

    def test_only_expected_host_dependencies(self):
        tree = ast.parse((INDEPENDENT / "service" / "scripts.py").read_text("utf8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                self.assertTrue(all(item.name in {"ast", "binascii", "math", "tokenize"}
                                    for item in node.names))
            if isinstance(node, ast.ImportFrom):
                self.assertEqual((node.module, [item.name for item in node.names]), ("io", ["StringIO"]))
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
                self.assertNotIn(node.func.id, {"exec", "eval", "compile", "__import__", "open",
                                                "getattr", "globals", "locals", "vars"})


if __name__ == "__main__":
    unittest.main()
