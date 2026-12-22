# SPDX-License-Identifier: MIT
"""Static 1.5 syntax fixtures and the local, authenticated translation endpoint."""
import asyncio
import importlib
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parents[1] / "port" / "independent"
with patch.object(sys, "path", [str(HERE), *sys.path]):
    from service import assembly


# Fixed source exercises. Each first operation and the resulting C expression
# follow the 1.5 translator. The original distribution is not a test dependency.
INTEL = {
    "mov": ("eax, edi", "COPY", "edi"),
    "lea": ("eax, [rdi + rsi*2 - 5]", "LEA", "edi + esi * 2U - 0x5U"),
    "movzx": ("eax, dil", "INT_ZEXT", "(uint32_t)dil"),
    "movsx": ("eax, di", "INT_SEXT", "(((uint32_t)di) ^ 0x8000U) - 0x8000U"),
    "movsxd": ("rax, edi", "INT_SEXT", "((edi) ^ 0x80000000ULL) - 0x80000000ULL"),
    "add": ("eax, 35", "INT_ADD", "eax + 0x23U"),
    "sub": ("eax, 3", "INT_SUB", "eax - 0x3U"),
    "imul": ("eax, edi, 7", "INT_MULT", "edi * 0x7U"),
    "xor": ("eax, 3", "INT_XOR", "eax ^ 0x3U"),
    "and": ("eax, 15", "INT_AND", "eax & 0xfU"),
    "or": ("eax, 2", "INT_OR", "eax | 0x2U"),
    "not": ("eax", "INT_NEGATE", "~eax"),
    "neg": ("eax", "INT_2COMP", "-eax"),
    "shl": ("eax, 2", "INT_LEFT", "eax << 2"),
    "sal": ("eax, 2", "INT_LEFT", "eax << 2"),
    "shr": ("eax, 1", "INT_RIGHT", "eax >> 1"),
    "sar": ("eax, 1", "INT_SRIGHT", "(eax >> 1) | ((eax >> 31) ? 0x80000000U : 0U)"),
    "rol": ("al, 1", "ROL", "((uint32_t)al << 1) | ((uint32_t)al >> 7)"),
    "ror": ("ax, 4", "ROR", "((uint32_t)ax << 12) | ((uint32_t)ax >> 4)"),
    "inc": ("eax", "INT_ADD", "eax + 0x1U"),
    "dec": ("eax", "INT_SUB", "eax - 0x1U"),
}
ARM = {
    "mov": ("w0,w1", "COPY", "w1"),
    "uxtw": ("x0,w1", "INT_ZEXT", "w1"),
    "sxtw": ("x0,w1", "INT_SEXT", "((w1) ^ 0x80000000ULL) - 0x80000000ULL"),
    "add": ("w0,w0,#35", "INT_ADD", "w0 + 0x23U"),
    "sub": ("w0,w1,w2", "INT_SUB", "w1 - w2"),
    "mul": ("x0,x1,x2", "INT_MULT", "x1 * x2"),
    "eor": ("w0,w1,w2", "INT_XOR", "w1 ^ w2"),
    "and": ("w0,w1,#7", "INT_AND", "w1 & 0x7U"),
    "orr": ("w0,w1,#1", "INT_OR", "w1 | 0x1U"),
    "mvn": ("w0,w1", "INT_NEGATE", "~w1"),
    "neg": ("w0,w1", "INT_2COMP", "-w1"),
    "lsl": ("w0,w1,#2", "INT_LEFT", "w1 << 2"),
    "lsr": ("w0,w1,#1", "INT_RIGHT", "w1 >> 1"),
    "asr": ("w0,w1,#1", "INT_SRIGHT", "(w1 >> 1) | ((w1 >> 31) ? 0x80000000U : 0U)"),
    "ror": ("w0,w1,#1", "ROR", "(w1 << 31) | (w1 >> 1)"),
}
ATT = {
    "movzbl %dil,%eax": "movzx eax,dil",
    "movswl %di,%eax": "movsx eax,di",
    "movslq %edi,%rax": "movsxd rax,edi",
    "movabsq $4096,%rax": "mov rax,4096",
    "leal 7(%rdi,%rdi,2), %eax": "lea eax,[rdi+rdi*2+7]",
    "leaq -3(,%rdi,8), %rax": "lea rax,[rdi*8-3]",
    "addl $35, %eax": "add eax,35",
    "imull $7,%edi,%eax": "imul eax,edi,7",
    "incw %ax": "inc ax",
    "negb %al": "neg al",
}


class AssemblyText(unittest.TestCase):
    def test_all_integer_spelling_fixtures(self):
        for arch, cases in (("intel", INTEL), ("arm64", ARM)):
            self.assertEqual(set(cases), set(assembly.INTEL if arch == "intel" else assembly.ARM))
            for mnemonic, (operands, opcode, expression) in cases.items():
                source = f"{mnemonic} {operands}\nret"
                with self.subTest(source=source):
                    doc = assembly.translate(source)
                    self.assertEqual(doc["architecture"], arch)
                    self.assertEqual(doc["operations"][0]["opcode"], opcode)
                    self.assertEqual(doc["listing"][0]["expression"], expression)
                    self.assertIn(f" = {expression};", doc["code"])
                    self.assertTrue(doc["returned"])
                    self.assertEqual(doc["values"], {})
                    self.assertNotIn("calculation", doc)
                    self.assertEqual(assembly.translate(source, arch), doc)

    def test_att_equivalents_and_constant_input_formats(self):
        for source, intel in ATT.items():
            with self.subTest(source=source):
                doc = assembly.translate(source+"\nretq", "att")
                self.assertEqual(doc["code"], assembly.translate(intel+"\nret", "intel")["code"])
                self.assertEqual(assembly.translate(source+"\nretq"), doc)
        for value in ("23h", "0b100011", "0x23", "035"):
            self.assertEqual(assembly.translate("mov eax,"+value)["listing"][0]["expression"], "0x23U")

    def test_source_lines_and_local_names_match_the_old_text_contract(self):
        source = "price:\n=> 0x4010 <price+2>: 89 f8 mov eax,edi\n4012: 01 f0 add eax,esi\nadd eax,1\nret"
        doc = assembly.translate(source)
        self.assertEqual(doc["code"], (
            "#include <stdint.h>\n\nuint32_t compute(uint32_t edi, uint32_t esi) {\n"
            "    const uint32_t value = edi;\n    const uint32_t sum = value + esi;\n"
            "    const uint32_t sum2 = sum + 0x1U;\n    return sum2;\n}\n"))
        self.assertEqual([(s["line"], s["address"]) for s in doc["listing"]],
                         [(2, "0x4010"), (3, "0x4012"), (4, None)])
        self.assertEqual(doc["output"]["id"], "line:4")
        self.assertEqual(doc["parameters"][1], {"name":"esi", "index":1, "size":4, "type":"uint32_t"})
        self.assertEqual(json.loads(json.dumps(doc)), doc)

    def test_input_arity_ret_and_limits(self):
        doc = assembly.translate("endbr64\nxor eax,eax\nmov ecx,0x2")
        self.assertEqual(doc["parameters"], [])
        self.assertFalse(doc["returned"])
        self.assertEqual(doc["output"]["text"], "value")
        self.assertTrue(doc["warnings"])
        self.assertEqual(assembly.translate("mov x0,xzr")["parameters"], [])
        self.assertEqual(assembly.translate("mov w0,#-1")["listing"][0]["expression"], "0xffffffffU")
        self.assertEqual(assembly.translate("mov w0,#1\n" * 128 + "ret")["output"]["id"], "line:128")
        self.assertEqual(assembly.translate("\n"*255 + "mov eax,1")["output"]["id"], "line:256")
        self.assertEqual(assembly.translate("mov eax,1;".ljust(16384))["width"], 32)
        self.assertEqual(assembly.translate("mov"+" "*504+"eax,1")["width"], 32)
        self.assertEqual(assembly.translate(".att_syntax prefix\n.text\nmovl %edi,%eax")["architecture"], "att")

    def test_reject_unsupported_syntax_or_excessive_data(self):
        for source in (
            "", "mov eax,1;".ljust(16385), "ret", "mov eax,1\n" * 129,
            "\n"*256 + "mov eax,1", "mov"+" "*505+"eax,1", "mov eax,[rdi]",
            "movl (%rdi), %eax", "ldr w0,[x1]", "jmp skip", "call any", "mov eax,edi\nret\ninc eax",
            "movzx eax,edi", "movzx eax,dil\nadd eax,edi", "movzbl %di,%eax", "mov eax,rax",
            "shl eax,32", "shr eax,ecx", "add w0,w0,#4294967296", "mov al,256",
            "mov eax,edi\nadd eax,esi\nadd eax,ebx\nadd eax,ecx\nadd eax,edx\nadd eax,r8d\n"
            "add eax,r9d\nadd eax,r10d\nadd eax,r11d",
        ):
            with self.subTest(source=source[:30]):
                with self.assertRaises(ValueError):
                    assembly.translate(source)
        with self.assertRaises(ValueError):
            assembly.translate("mov eax,edi", "unknown")


class ArithmeticPreview(unittest.TestCase):
    def test_15_numeric_contract(self):
        source = "add w0,w0,w1\nret"
        self.assertNotIn("calculation", assembly.translate(source, preview="constant"))
        calc = assembly.translate(source, preview="example")["calculation"]
        self.assertEqual(calc["status"], "evaluated")
        self.assertEqual(calc["width"], 32)
        self.assertEqual(calc["solutions"], [{
            "inputs": {"input:w0": "0x41", "input:w1": "0x41"}, "value": "0x82",
            "trace": [{"id":"line:1", "operation_id":"step:1", "line":1, "address":None,
                       "opcode":"INT_ADD", "value":"0x82", "width":32}]
        }])
        calc = assembly.translate(source, calculation={"value_id":"line:1",
            "inputs":{"input:w0":"30", "input:w1":"0b1100"}})["calculation"]
        self.assertEqual(calc["solutions"][0]["value"], "0x2a")

    def test_direct_integer_steps(self):
        for source, value in [
            ("mov eax,30\nadd eax,12\nret", "0x2a"),
            ("mov al,255\nadd al,1", "0x0"),
            ("mov x0,#1\nneg x0,x0\nret", "0xffffffffffffffff"),
            ("mov eax,edi\nmov eax,12\nret", "0xc")
        ]:
            doc = assembly.translate(source, preview="constant")
            self.assertEqual(doc["calculation"]["solutions"][0]["value"], value)
        source = "imull $3,%edi,%eax\nsubl $5,%eax\nretq"
        for line, value in [(1,"0x2d"), (2,"0x28")]:
            calculation = {"value_id":f"line:{line}", "inputs":{"input:edi":"0x0f"}}
            doc = assembly.translate(source, "att", calculation=calculation)
            result = doc["calculation"]["solutions"][0]
            self.assertEqual(result["value"], value)
            self.assertEqual(len(result["trace"]), line)

    def test_return_can_select_an_earlier_write_without_losing_precision(self):
        doc = assembly.translate("mov rax,rdi\nadd rsi,3\nret", preview="example")
        self.assertEqual(doc["output"]["id"], "line:1")
        self.assertEqual(doc["calculation"]["solutions"][0]["inputs"], {"input:rdi":"0x41"})
        doc = assembly.translate("mov rax,rdi\nadd rsi,3\nret", calculation={
            "value_id":"line:1", "inputs":{"input:rdi":"18446744073709551615"}, "target":None})
        result = doc["calculation"]["solutions"][0]
        self.assertEqual(result["value"], "0xffffffffffffffff")
        self.assertEqual(len(result["trace"]), 1)

    def test_no_missing_or_unlisted_numbers(self):
        source = "add w0,w0,w1\nret"
        good = {"input:w0":"15", "input:w1":"3"}
        for override in ({"target":"42"}, {"value_id":"line:2"}, {"inputs":{"input:w0":"3"}},
                         {"inputs":{**good,"extra":"5"}}, {"inputs":{**good,"input:w0":"4294967296"}},
                         {"inputs":{**good,"input:w0":"2+2"}}, {"inputs":{**good,"input:w0":"0"*69}}):
            with self.assertRaises(ValueError):
                assembly.translate(source, calculation={"value_id":"line:1", "inputs":good, **override})
        source = "mov eax,3\nshl eax,1\nret"
        self.assertNotIn("calculation", assembly.translate(source, preview="example"))
        with self.assertRaises(ValueError):
            assembly.translate(source, calculation={"value_id":"line:2"})


class AssemblyEndpoint(unittest.IsolatedAsyncioTestCase):
    async def test_staged_authenticated_translation_and_long_document(self):
        import httpx
        from isolated_service import stage
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        stage(root)
        package = "_rmx_assembly_fixture"
        (root / "reversemaxxing").rename(root / package)
        self.enterContext(patch.object(sys, "path", [str(root), *sys.path]))
        self.enterContext(patch.dict(os.environ, {"HOME":str(root), "RMX_DATA_DIR":str(root / "data"),
                                                "RMX_USER_HOME":str(root), "RMX_TOKEN":"lesson-token"}))
        self.enterContext(patch.object(asyncio, "create_subprocess_exec",
                                       side_effect=AssertionError("Unexpected child process")))
        self.enterContext(patch.object(httpx.AsyncHTTPTransport, "handle_async_request",
                                       side_effect=AssertionError("Unexpected external request")))
        api = importlib.import_module(package + ".app")
        self.addAsyncCleanup(api.engine.close)
        self.addAsyncCleanup(api.guide.close)
        self.addAsyncCleanup(api.debugger.close)
        self.addCleanup(self.unload, package)
        client = await self.enterAsyncContext(httpx.AsyncClient(
            transport=httpx.ASGITransport(app=api.app), base_url="http://testserver", trust_env=False))
        path = "/api/assembly"
        source = "\n"*249 + "mov eax,edi\nadd eax,35\nret"
        body = {"source":source, "architecture":"auto", "calculation":None, "preview":None}
        self.assertEqual((await client.post(path, json=body)).status_code, 401)
        client.headers["Authorization"] = "Bearer lesson-token"
        response = await client.post(path, json=body)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json(), assembly.translate(source))
        for fixture, architecture, statement, line in [
            ("price:\nmov eax,000000000000000000000035\n\nret ; price\n.size price, .-price",
             "auto", "const uint32_t value = 0x23U;", 2),
            ("movl %edi,%eax\naddl %esi,%eax\nretq", "att", "const uint32_t sum = value + esi;", 2),
            ("mov x0,#2\nadd x0,x0,#8", "arm64", "const uint64_t sum = value + 0x8ULL;", 2)
        ]:
            result = await client.post(path, json={"source":fixture,"architecture":architecture})
            self.assertEqual(result.status_code, 200, result.text)
            self.assertIn(statement, result.json()["code"])
            self.assertEqual(result.json()["listing"][-1]["line"], line)
            self.assertNotIn("calculation", result.json())
            self.assertEqual(result.json()["values"], {})
        for options, value in [({"preview":"example"}, "0x64"),
                               ({"calculation":{"value_id":"line:251","inputs":{"input:edi":"7"}}}, "0x2a")]:
            response = await client.post(path, json={**body, **options})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["calculation"]["solutions"][0]["value"], value)
        for change in ({"calculation":{}},{"preview":"other"},{"architecture":"unknown"},
                       {"calculation":{"value_id":"line:251","target":"42"}},
                       {"calculation":{"value_id":"line:251","inputs":{"input:edi":"1"*69}}},
                       {"calculation":{"value_id":"line:251","inputs":{}}},
                       {"source":"x"*16385},{"source":"mov eax,[rdi]"}):
            self.assertEqual((await client.post(path, json={**body, **change})).status_code, 422)
        pid = api.store.create_project("Class")["id"]
        doc = {"format":"rmx.assembly/1","architecture":"x86_64","source":source+" ;"+"."*9000,
               "name":"price.s","mode":"translate","step":0,"line":251,"input":"1","target":"2"}
        address = f"/api/projects/{pid}/assembly"
        written = await client.put(address,json={"revision":0,"assembly":doc})
        self.assertEqual(written.status_code,200,written.text)
        self.assertEqual((await client.get(address)).json()["assembly"],doc)

    @staticmethod
    def unload(package):
        for name in list(sys.modules):
            if name == package or name.startswith(package+"."):
                del sys.modules[name]
