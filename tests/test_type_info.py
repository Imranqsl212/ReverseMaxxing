# SPDX-License-Identifier: MIT
"""Read type evidence from synthetic objects and a self-built DWARF example."""
import asyncio
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

from isolated_service import stage


ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("types_view", ROOT / "port/independent/service/type_info.py")
types_view = importlib.util.module_from_spec(spec)
spec.loader.exec_module(types_view)
spec = importlib.util.spec_from_file_location("type_tokens", ROOT / "port/independent/service/listing.py")
type_tokens = importlib.util.module_from_spec(spec)
spec.loader.exec_module(type_tokens)
NATIVE = os.environ.get("RMX_ENGINE_PACKAGES")


class Example:
    def __init__(self, name, size, target=None, category="/DWARF"):
        self.name = name
        self.size = size
        self.target = target
        self.category = category

    def getDisplayName(self):
        return self.name

    def getLength(self):
        return self.size

    def getPathName(self):
        return self.category + "/" + self.name

    def getCategoryPath(self):
        return self.category

    def getDataType(self):
        return self.target


class Pointer(Example):
    pass


class Integer(Example):
    def __init__(self, name, size, signed):
        super().__init__(name, size)
        self.signed = signed

    def isSigned(self):
        return self.signed


class Enumeration(Example):
    def __init__(self, name, size, state, values):
        super().__init__(name, size)
        self.state = state
        self.values = values

    def getSignedState(self):
        return self.state

    def getNames(self):
        return list(self.values)

    def getValue(self, name):
        return self.values[name]

    def getCount(self):
        return len(self.values)


class Array(Example):
    def __init__(self, count, element):
        super().__init__(f"{element.name}[{count}]", max(1, count * element.size), element)
        self.count = count

    def getNumElements(self):
        return self.count

    def getElementLength(self):
        return self.target.size

    def isZeroLength(self):
        return self.count == 0


class Alias(Example):
    pass


class Prototype(Example):
    def __init__(self, name, result, *params):
        super().__init__(name, -1, result)
        self.params = params

    def getReturnType(self):
        return self.target

    def hasVarArgs(self):
        return True

    def getArguments(self):
        return self.params


def parameter(name, dtype):
    value = Mock()
    value.getName.return_value = name
    value.getDataType.return_value = dtype
    return value


class Structure(Example):
    def getDefinedComponents(self):
        field = Mock()
        field.getFieldName.return_value = "next"
        field.getOffset.return_value = 8
        field.getLength.return_value = 8
        field.getDataType.return_value = self.target
        field.isBitFieldComponent.return_value = False
        return [field]

    def getNumDefinedComponents(self):
        return 1


class TypeRecords(unittest.TestCase):
    def test_local_iterator_order_cannot_renumber_types_or_parameters(self):
        fn, high = Mock(), Mock()
        fn.getSignatureSource.return_value = "IMPORTED"
        fn.getReturnType.return_value = Integer("int", 4, True)
        args = [parameter("z", Integer("unsigned", 4, False)),
                parameter("a", Integer("short", 2, True))]
        fn.getParameterCount.return_value = len(args)
        fn.getParameter.side_effect = args.__getitem__
        records = [parameter("uStack_e", Integer("uchar", 1, False)),
                   parameter("uStack_3", Integer("char", 1, True)),
                   parameter("local_4", Integer("long", 8, True)),
                   parameter("local_4", Integer("byte", 1, False))]
        for record in records:
            record.isParameter.return_value = False

        def graph(order):
            high.getLocalSymbolMap.return_value.getSymbols.return_value = iter(order)
            return types_view._describe(fn, high, [("integer", Integer)])

        first = graph(records)
        self.assertEqual(first, graph(reversed(records)))
        self.assertFalse(first["partial"])
        self.assertEqual([r["name"] for r in first["variables"][:3]], ["", "z", "a"])
        links = [(r["name"], first["types"][r["ref"]]["name"]) for r in first["variables"][3:]]
        self.assertCountEqual(links, [("uStack_e", "uchar"), ("uStack_3", "char"),
                                     ("local_4", "long"), ("local_4", "byte")])

    def test_unsigned_enum_interprets_long_bits_only_for_an_explicit_unsigned_state(self):
        for size in (1, 2, 4, 8):
            top = 1 << (8 * size - 1)
            enum = Enumeration("Ink", size, "UNSIGNED", {"low": 0, "high": -top, "max": -1, "alias": -1})
            graph = types_view._Catalog([("enum", Enumeration), ("alias", Alias)])
            graph.ref(Alias("Frame", size, Alias("Shade", size, enum)))
            graph.ref(Enumeration("Negative", size, "SIGNED", {"min": -top, "minus": -1}))
            graph.ref(Enumeration("Untyped", size, "NONE", {"raw": -1}))
            outer, inner, unsigned, signed, unknown = json.loads(json.dumps(graph.types))
            with self.subTest(size=size):
                self.assertEqual([t["signed"] for t in (outer, inner, unsigned)], [False] * 3)
                self.assertEqual([v["value"] for v in unsigned["values"]],
                                 ["0", str(top), str(top * 2 - 1), str(top * 2 - 1)])
                self.assertEqual([v["value"] for v in signed["values"]], [str(-top), "-1"])
                self.assertNotIn("signed", unknown)
                self.assertEqual(unknown["values"][0]["value"], "-1")
                self.assertFalse(graph.partial)

    def test_impossible_enum_value_does_not_wrap_or_erase_siblings(self):
        for state, overflow in (("UNSIGNED", -257), ("UNSIGNED", 256), ("SIGNED", 128), ("SIGNED", -129)):
            with self.subTest(state=state, overflow=overflow):
                view = types_view._Catalog([("enum", Enumeration)])
                view.ref(Enumeration("Level", 1, state, {"bad": overflow, "ok": 12}))
                self.assertTrue(view.partial)
                self.assertEqual(view.types[0]["values"], [{"name": "ok", "value": "12"}])
                self.assertEqual(view.types[0]["count"], 2)

    def test_unknown_array_count_or_invalid_stride_retains_independent_element_type(self):
        for stride in (-1, 0, 3, None):
            arr = Array(4, Integer("short", 2, True))
            if stride is None:
                arr.getNumElements = Mock(side_effect=RuntimeError("lost count"))
            else:
                arr.getElementLength = Mock(return_value=stride)
            graph = types_view._Catalog([("array", Array), ("integer", Integer)])
            graph.ref(arr)
            with self.subTest(stride=stride):
                self.assertTrue(graph.partial)
                self.assertEqual(graph.types[0]["target"], 1)
                self.assertTrue(graph.types[1]["signed"])
                self.assertEqual(graph.types[0].get("count"), None if stride is None else 4)
                self.assertEqual(graph.types[0].get("element_size"), 2 if stride is None else None)

    def test_invalid_bit_ranges_prevent_gap_claims_but_preserve_other_fields(self):
        for start, width, length, valid in ((7, 4, 1, False), (-1, 3, 1, False), (0, -1, 1, False),
                                            (5, 6, 2, True), (0, 0, 0, True)):
            first, other = Mock(), Mock()
            first.getFieldName.return_value = "part"
            first.getOffset.return_value = 0
            first.getLength.return_value = length
            first.isBitFieldComponent.return_value = True
            bit = first.getDataType.return_value
            bit.getBitOffset.return_value = start
            bit.getBitSize.return_value = width
            bit.getBaseDataType.return_value = Integer("uint", 4, False)
            other.getFieldName.return_value = "row"
            other.getOffset.return_value = 2
            other.getLength.return_value = 2
            other.isBitFieldComponent.return_value = False
            other.getDataType.return_value = Integer("short", 2, True)
            sample = Structure("Channels", 4)
            sample.getDefinedComponents = lambda: [first, other]
            sample.getNumDefinedComponents = lambda: 2
            graph = types_view._Catalog([("struct", Structure), ("integer", Integer)])
            graph.ref(sample)
            item = graph.types[0]
            with self.subTest(start=start, width=width, length=length):
                self.assertEqual(graph.partial, not valid)
                self.assertEqual("gaps" in item, valid)
                self.assertEqual([m["name"] for m in item["members"]], ["part", "row"] if valid else ["row"])

    def test_long_labels_cannot_silently_collapse_into_one_enumerator(self):
        prefix = "color_" + "x" * 210
        graph = types_view._Catalog([("enum", Enumeration)])
        graph.ref(Enumeration("Tone", 4, "NONE", {prefix + "Blue": 1, prefix + "Red": 2}))
        names = [e["name"] for e in graph.types[0]["values"]]
        self.assertTrue(graph.partial)
        self.assertNotEqual(*names)
        self.assertTrue(all("…" in name and len(name) <= 200 for name in names))

    def test_broken_local_iterator_does_not_erase_a_known_signature(self):
        fn, high = Mock(), Mock()
        fn.getSignatureSource.return_value = "IMPORTED"
        fn.getReturnType.return_value = Integer("int", 4, True)
        fn.getParameterCount.return_value = 1
        fn.getParameter.return_value = parameter("input", Integer("short", 2, True))

        def interrupted():
            saved = parameter("known", Integer("short", 2, True))
            saved.isParameter.return_value = False
            yield saved
            raise RuntimeError("lost local symbol iterator")

        for stream, expected in ((None, ["", "input"]), (interrupted(), ["", "input", "known"])):
            high.getLocalSymbolMap.return_value.getSymbols.return_value = stream
            data = types_view._describe(fn, high, [("integer", Integer)])
            self.assertTrue(data["partial"])
            self.assertEqual([v["name"] for v in data["variables"]], expected)
            self.assertEqual([v["source"] for v in data["variables"][:2]], ["imported", "imported"])

    def test_color_member_value_and_containing_symbol_use_separate_type_links(self):
        color = Example("Color", 3)
        component = Integer("u8", 1, False)
        token = Mock()
        token.getHighSymbol.return_value.getDataType.return_value = color
        token.getHighSymbol.return_value.getName.return_value = "color"
        token.getHighSymbol.return_value.isParameter.return_value = True
        token.getHighSymbol.return_value.getCategoryIndex.return_value = 1
        token.getHighSymbol.return_value.getId.return_value = 9007199254740993
        node = token.getVarnode.return_value
        node.getSize.return_value = 1
        high = node.getHigh.return_value
        high.getDataType.return_value = component
        graph = types_view._Catalog([("integer", Integer)])
        for offset in (0, 2, 3, -1):
            high.getOffset.return_value = offset
            item = {"kind": "variable", "text": "color"}
            type_tokens._token_evidence(token, "ClangVariableToken", item, graph.ref, None)
            self.assertEqual(graph.types[item["type_ref"]]["name"], "u8")
            self.assertEqual(graph.types[item["symbol_ref"]]["name"], "Color")
            self.assertEqual((item["parameter"], item["parameter_symbol"]), (1, "9007199254740993"))
            self.assertEqual(item.get("symbol_offset"), offset if offset in (0, 2) else None)
            token.getHighSymbol.assert_called_with(None)

    def test_declaration_and_an_unsymbolized_value_never_borrow_by_name(self):
        graph = types_view._Catalog([])
        token = Mock()
        token.getVarnode.return_value = None
        token.getHighSymbol.return_value.getDataType.return_value = Example("Color", 3)
        token.getHighSymbol.return_value.getName.return_value = "color"
        token.getHighSymbol.return_value.isParameter.return_value = False
        declaration = {"kind": "variable", "text": "color"}
        type_tokens._token_evidence(token, "ClangVariableToken", declaration, graph.ref, None)
        self.assertEqual(declaration, {"kind": "variable", "text": "color", "symbol_ref": 0})
        token = Mock()
        token.getVarnode.return_value.getHigh.return_value.getDataType.return_value = Example("byte", 1)
        token.getHighSymbol.return_value = None
        value = {"kind": "variable", "text": "color"}
        type_tokens._token_evidence(token, "ClangVariableToken", value, graph.ref, None)
        self.assertEqual(value, {"kind": "variable", "text": "color", "type_ref": 1})
        token.getHighSymbol.assert_called_once_with(None)
        token.getHighSymbol.return_value = Mock()
        token.getHighSymbol.return_value.getName.return_value = "tmp"
        token.getHighSymbol.return_value.getDataType.return_value = Example("undefined1", 1)
        type_tokens._token_evidence(token, "ClangVariableToken", value, graph.ref, None)
        self.assertNotIn("symbol_ref", value)

    def test_subpiece_requires_an_exact_whole_named_input_and_known_byte_order(self):
        token = Mock()
        node = token.getVarnode.return_value
        node.getSize.return_value = 2
        node.getHigh.return_value.getDataType.return_value = Integer("u16", 2, False)
        dest = token.getHighSymbol.return_value
        dest.getName.return_value = "item_local"
        op = token.getPcodeOp.return_value
        op.getMnemonic.return_value = "SUBPIECE"
        op.getNumInputs.return_value = 2
        op.getOutput.return_value = node
        node.getDef.return_value = op
        whole, low = Mock(), Mock()
        op.getInput.side_effect = [whole, low].__getitem__
        whole.getSize.return_value = 8
        low.isConstant.return_value = True
        low.getOffset.return_value = 1
        high = whole.getHigh.return_value
        high.getOffset.return_value = -1
        symbol = high.getSymbol.return_value
        symbol.getName.return_value = "item"
        symbol.getDataType.return_value = Example("Item", 8)
        symbol.isParameter.return_value = True
        symbol.getCategoryIndex.return_value = 0
        symbol.getId.return_value = 700
        graph = types_view._Catalog([("integer", Integer)])

        def inspect(order=False):
            item = {"kind": "variable", "text": "item"}
            type_tokens._token_evidence(token, "ClangVariableToken", item, graph.ref, None, order)
            self.assertEqual(graph.types[item["type_ref"]]["name"], "u16")
            return item

        for order, pos in ((False, 1), (True, 5)):
            item = inspect(order)
            self.assertEqual(graph.types[item["symbol_ref"]]["name"], "Item")
            self.assertEqual((item["parameter_symbol"], item["symbol_source"], item["symbol_offset"]),
                             ("700", "SUBPIECE", pos))
        self.assertNotIn("symbol_ref", inspect(None))
        for call, invalid in ((op.getMnemonic, "COPY"), (op.getOutput, Mock()), (node.getDef, None),
                              (low.isConstant, False), (low.getOffset, -1), (low.getOffset, 7),
                              (whole.getSize, 6), (high.getOffset, 1), (symbol.getName, "other"),
                              (high.getSymbol, None), (symbol.getDataType, None)):
            good, call.return_value = call.return_value, invalid
            self.assertNotIn("symbol_ref", inspect())
            call.return_value = good

    def test_callback_recursion_and_truncation_keep_the_pointer_target(self):
        integer = Integer("short", 2, True)
        pointer = Pointer("step *", 8)
        pointer.target = Prototype("step", integer, parameter("value", integer), parameter("next", pointer))
        kinds = [("pointer", Pointer), ("function", Prototype), ("integer", Integer)]
        library = types_view._Catalog(kinds)
        library.ref(pointer)
        ptr, fn, value = library.types
        self.assertEqual((ptr["target"], fn["return_ref"], fn["count"]), (1, 2, 2))
        self.assertEqual(fn["parameters"], [{"name": "value", "ref": 2}, {"name": "next", "ref": 0}])
        self.assertTrue(fn["variadic"])
        self.assertTrue(value["signed"])
        self.assertFalse(library.partial)
        limited = types_view._Catalog(kinds)
        limited.arguments_left = 1
        limited.ref(pointer)
        self.assertEqual(limited.types[1]["parameters"], fn["parameters"][:1])
        self.assertEqual(limited.types[1]["count"], 2)
        self.assertTrue(limited.partial)

    def test_unavailable_variable_does_not_remove_known_signature_or_later_local(self):
        fn, high = Mock(), Mock()
        fn.getSignatureSource.return_value = "IMPORTED"
        fn.getReturnType.return_value = Integer("int", 4, True)
        fn.getParameterCount.return_value = 1
        fn.getParameter.return_value = parameter("in", Integer("short", 2, False))
        broken, intact = parameter("broken", None), parameter("kept", Integer("int", 4, True))
        broken.isParameter.return_value = intact.isParameter.return_value = False
        broken.getDataType.side_effect = RuntimeError("type unavailable")
        high.getLocalSymbolMap.return_value.getSymbols.return_value = [broken, intact]
        data = types_view._describe(fn, high, [("integer", Integer)])
        self.assertTrue(data["partial"])
        self.assertEqual([(v["role"], v["name"]) for v in data["variables"]],
                         [("return", ""), ("parameter", "in"), ("local", "kept")])
        self.assertEqual(data["variables"][-1]["source"], "inferred")

    def test_independent_enum_budget_and_large_java_arrays(self):
        small = Enumeration("Two", 1, "NONE", {"a": 0, "b": 1})
        wide = Enumeration("Wide", 4, "NONE", {})
        wide.getCount = Mock(return_value=types_view.MAX_JAVA_COMPONENTS + 1)
        wide.getNames = Mock(side_effect=AssertionError("must skip oversized tables"))
        library = types_view._Catalog([("enum", Enumeration)])
        library.values_left = 1
        library.ref(wide)
        library.ref(small)
        wide.getNames.assert_not_called()
        self.assertEqual(library.types[0]["values"], [])
        self.assertEqual(library.types[1]["values"], [{"name": "a", "value": "0"}])
        self.assertEqual(library.types[1]["count"], 2)
        self.assertEqual(library.fields_left, types_view.MAX_FIELDS)
        self.assertTrue(library.partial)

    def test_partial_metadata_preserves_known_values_and_array_target(self):
        colors = Enumeration("Colors", 4, "NONE", {"red": 5})
        colors.getSignedState = Mock(side_effect=RuntimeError("signedness unavailable"))
        values = Array(5, colors)
        values.getElementLength = Mock(side_effect=RuntimeError("stride unavailable"))
        library = types_view._Catalog([("array", Array), ("enum", Enumeration)])
        library.ref(values)
        self.assertTrue(library.partial)
        self.assertNotIn("element_size", library.types[0])
        self.assertEqual(library.types[0]["target"], 1)
        self.assertNotIn("signed", library.types[1])
        self.assertEqual(library.types[1]["values"], [{"name": "red", "value": "5"}])

    def test_bit_fields_link_to_their_base_and_share_storage(self):
        group = Structure("Palette", 4)
        base = Integer("uint", 4, False)
        parts = []
        for name, start, bits in [("hue", 0, 5), ("tone", 5, 3)]:
            part = Mock()
            part.getFieldName.return_value = name
            part.getOffset.return_value = 0
            part.getLength.return_value = 1
            part.isBitFieldComponent.return_value = True
            bit_type = part.getDataType.return_value
            bit_type.getBitOffset.return_value = start
            bit_type.getBitSize.return_value = bits
            bit_type.getBaseDataType.return_value = base
            parts.append(part)
        group.getDefinedComponents = lambda: parts
        group.getNumDefinedComponents = lambda: len(parts)
        library = types_view._Catalog([("struct", Structure), ("integer", Integer)])
        library.ref(group)
        body, integer = library.types
        self.assertEqual([(m["bit_offset"], m["bits"], m["ref"]) for m in body["members"]],
                         [(0, 5, 1), (5, 3, 1)])
        self.assertFalse(integer["signed"])
        self.assertEqual(body["gaps"], [{"offset": 1, "size": 3}])

    def test_overlapping_union_members_invalid_ranges_and_forward_declarations(self):
        members = [{"offset": 0, "size": n} for n in (3, 5, 1)]
        self.assertEqual(types_view._gaps(members, 8), [{"offset": 5, "size": 3}])
        self.assertIsNone(types_view._gaps(members, 4))
        self.assertIsNone(types_view._gaps([{"offset": -1, "size": 1}], 4))
        forward = Structure("Pending", 1)
        forward.isNotYetDefined = forward.isZeroLength = lambda: True
        forward.getDefinedComponents = lambda: []
        forward.getNumDefinedComponents = lambda: 0
        library = types_view._Catalog([("struct", Structure)])
        library.ref(forward)
        self.assertEqual(library.types[0]["size"], -1)
        self.assertNotIn("gaps", library.types[0])

    def test_enum_exact_values_and_aliases_do_not_assert_unknown_signedness(self):
        values = {"low": -9223372036854775808, "a": 9007199254740993,
                  "b": 9007199254740993, "top": 9223372036854775807}
        library = types_view._Catalog([("enum", Enumeration)])
        library.ref(Enumeration("Level", 8, "SIGNED", values))
        library.ref(Enumeration("Channel", 4, "UNSIGNED", {"all": 4294967295}))
        library.ref(Enumeration("Small", 4, "NONE", {"first": 1}))
        signed, unsigned, unknown = json.loads(json.dumps(library.types))
        self.assertTrue(signed["signed"])
        self.assertEqual(signed["values"], [{"name": k, "value": str(v)} for k, v in values.items()])
        self.assertFalse(unsigned["signed"])
        self.assertEqual(unsigned["values"][0]["value"], "4294967295")
        self.assertNotIn("signed", unknown)
        self.assertFalse(library.partial)

    def test_unsigned_alias_nested_stride_and_zero_length(self):
        word = Alias("Cell", 2, Integer("ushort", 2, False))
        table = Array(3, Array(5, word))
        library = types_view._Catalog([("integer", Integer), ("array", Array), ("alias", Alias)])
        library.ref(table)
        library.ref(Array(0, word))
        outer, inner, alias, value, flex = library.types
        self.assertEqual((outer["count"], outer["element_size"], outer["size"]), (3, 10, 30))
        self.assertEqual((inner["count"], inner["element_size"], inner["size"]), (5, 2, 10))
        self.assertEqual((outer["target"], inner["target"], alias["target"]), (1, 2, 3))
        self.assertEqual(value["kind"], "scalar")
        self.assertFalse(value["signed"])
        self.assertFalse(alias["signed"])
        self.assertNotIn("signed", outer)
        self.assertEqual(flex["size"], 0)

    def test_gaps_require_complete_members_and_account_for_tail(self):
        library = types_view._Catalog([("struct", Structure)])
        library.ref(Structure("Node", 24, Example("long", 8)))
        self.assertEqual(library.types[0]["gaps"], [{"offset": 0, "size": 8}, {"offset": 16, "size": 8}])
        library.fields_left = 0
        library.ref(Structure("Other", 24))
        self.assertNotIn("gaps", library.types[2])
        self.assertTrue(library.partial)

    def test_recursive_types_use_references_and_do_not_include_source_paths(self):
        body = Structure("Node", 16, category="/DWARF/project/file.c")
        pointer = body.target = Pointer("Node *", 8, body)
        library = types_view._Catalog([("pointer", Pointer), ("struct", Structure)])
        self.assertEqual(library.ref(pointer), 0)
        self.assertEqual(library.types[1]["debug"], "DWARF")
        self.assertEqual(library.types[1]["members"], [{"name": "next", "offset": 8, "size": 8, "ref": 0}])
        self.assertEqual(library.ref(Example("Node", 16, category="/other")), 2)
        self.assertNotIn("file.c", json.dumps(library.types))

    def test_depth_and_member_limits_mark_incomplete_types(self):
        value = Example("int", 4)
        for i in range(40):
            value = Pointer("P" + str(i), 8, value)
        library = types_view._Catalog([("pointer", Pointer)])
        library.ref(value)
        self.assertTrue(library.partial)
        self.assertEqual(len(library.types), types_view.MAX_DEPTH)
        self.assertIsNone(library.types[-1]["target"])
        limited = types_view._Catalog([("struct", Structure)])
        limited.fields_left = 0
        limited.ref(Structure("Node", 16))
        self.assertTrue(limited.partial)
        self.assertEqual(limited.types[0]["members"], [])

    def test_decompiler_and_declared_signatures_are_distinct(self):
        fn, high = Mock(), Mock()
        fn.getSignatureSource.return_value = "DEFAULT"
        high.getFunctionPrototype.return_value.getReturnType.return_value = Example("long", 8, category="/")
        table = high.getLocalSymbolMap.return_value
        table.getNumParams.return_value = 0
        table.getSymbols.return_value = []
        inferred = types_view._describe(fn, high, ())
        self.assertEqual(inferred["variables"][0]["source"], "inferred")
        self.assertIsNone(inferred["types"][0]["debug"])
        fn.getSignatureSource.return_value = "IMPORTED"
        fn.getParameterCount.return_value = 0
        fn.getReturnType.return_value = Example("int", 4)
        declared = types_view._describe(fn, high, ())
        self.assertEqual(declared["variables"][0]["source"], "imported")
        self.assertEqual(declared["types"][0]["name"], "int")

    def test_return_and_declared_parameters_share_one_budget(self):
        fn = Mock()
        fn.getSignatureSource.return_value = "USER_DEFINED"
        fn.getReturnType.return_value = Example("int", 4)
        fn.getParameterCount.return_value = 2000
        fn.getParameter.return_value.getName.return_value = "x"
        fn.getParameter.return_value.getDataType.return_value = Example("char", 1)
        declared = types_view._describe(fn, None, ())
        self.assertTrue(declared["partial"])
        self.assertEqual(len(declared["variables"]), types_view.MAX_VARIABLES)
        self.assertEqual(declared["variables"][-1]["source"], "user")


@unittest.skipUnless(NATIVE and sys.platform == "darwin" and shutil.which("clang") and shutil.which("ld.lld"),
                     "requires local Ghidra, Clang and ld.lld on Mac")
class NativeTypeRecords(unittest.IsolatedAsyncioTestCase):
    async def test_dwarf_nested_types_from_local_source(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            stage(home)
            source = home / "sample.c"
            source.write_text("""
                typedef struct Ticket {
                    int adults;
                    unsigned short children;
                    char label[18];
                    struct Ticket *next;
                } Ticket;
                int admission(const Ticket *t) {
                    int fare = t->adults*300 + t->children*150;
                    return fare - (t->adults + t->children >= 5 ? 200 : 0);
                }
                enum Mode { muted = -3, vivid = 9 };
                struct Point { short y; unsigned short x; };
                struct Layer {
                    unsigned char tag;
                    enum Mode mode;
                    unsigned short grid[2][3];
                    struct Point origin;
                    unsigned (*scale)(short, unsigned);
                    unsigned char tone;
                };
                // Assert the reference layout on the same target as the DWARF.
                #define AT(field, pos) _Static_assert(__builtin_offsetof(struct Layer, field) == pos, #field)
                AT(tag, 0); AT(mode, 4); AT(grid, 8); AT(origin, 20); AT(scale, 24); AT(tone, 32);
                _Static_assert(sizeof(struct Layer) == 40, "layer size");
                _Static_assert(sizeof(struct Point) == 4, "point size");
                _Static_assert(sizeof(unsigned short[3]) == 6, "row stride");
                unsigned display(const struct Layer *layer) {
                    return layer->mode == muted ? layer->tone :
                           layer->scale(layer->origin.y, layer->grid[1][2]);
                }
                typedef unsigned char u8;
                struct Color { u8 red, green, blue; };
                _Static_assert(sizeof(struct Color) == 3, "color layout");
                unsigned luminance(struct Color color) {
                    return (77u * color.red + 150u * color.green + 29u * color.blue + 128u) / 256u;
                }
                unsigned long long limit(void) { return 0xfedcba9876543210ULL; }
                int main(void) { Ticket t = {2,3,"Family",0}; return admission(&t); }
            """)
            # The executable is an offline fixture. Never launch it.
            for args in [
                ["clang", "-target", "x86_64-linux-gnu", "-gdwarf-4", "-g", "-O0",
                 "-c", "sample.c", "-o", "sample.o"],
                ["ld.lld", "--entry", "main", "-o", "sample", "sample.o"],
            ]:
                await asyncio.to_thread(subprocess.run, args, cwd=tmp, check=True, timeout=60)
            (home / "reversemaxxing").rename(home / "_rmx_type_fixture")
            with patch.object(sys, "path", [tmp, *sys.path]):
                engine = importlib.import_module("_rmx_type_fixture.engine")
                try:
                    file = home / "sample"
                    digest = hashlib.sha256(file.read_bytes()).hexdigest()
                    with patch.object(engine, "_packages", return_value=Path(NATIVE).resolve()):
                        _, summary = await engine.analyze(file, digest)
                        address = next(f["address"] for f in summary["functions"] if f["name"] == "admission")
                        detail = await engine.detail(digest, address)
                        display = next(f["address"] for f in summary["functions"] if f["name"] == "display")
                        shown = await engine.detail(digest, display)
                        palette = shown["type_info"]
                        limit = next(f["address"] for f in summary["functions"] if f["name"] == "limit")
                        bound = await engine.detail(digest, limit)
                        entry = next(f["address"] for f in summary["functions"] if f["name"] == "main")
                        main = await engine.detail(digest, entry)
                        luma = next(f["address"] for f in summary["functions"] if f["name"] == "luminance")
                        color_fn = await engine.detail(digest, luma)
                    color_types = color_fn["type_info"]["types"]
                    self.assertEqual(color_fn["parameter_counts"], {"database": 1, "high": 1})
                    self.assertEqual(bound["parameter_counts"], {"database": 0, "high": 0})
                    color_ref = next(i for i, t in enumerate(color_types)
                                     if t["name"] == "Color" and t["kind"] == "struct")
                    tokens = [t for t in color_fn["line_map"] if t["kind"] == "variable" and t["text"] == "color"]
                    self.assertTrue(any(t.get("symbol_ref") == color_ref and "type_ref" not in t
                                        for t in tokens), tokens)
                    self.assertTrue(any(t.get("symbol_ref") == color_ref and "type_ref" in t
                                        and color_types[t["type_ref"]]["size"] == 1 for t in tokens), tokens)
                    pieces = [t for t in tokens if t.get("symbol_source") == "SUBPIECE"]
                    self.assertEqual(sorted(t["symbol_offset"] for t in pieces), [0, 1, 2])
                    self.assertTrue(all(t["symbol_ref"] == color_ref and t["parameter"] == 0 and
                                        t["parameter_symbol"] == color_fn["parameters"][0]["symbol_id"]
                                        for t in pieces))
                    self.assertEqual(color_types[color_ref]["size"], 3)
                    self.assertFalse(shown["token_details_clipped"])
                    bits = next(t["scalar"] for t in bound["line_map"] if t["text"].lower() == "0xfedcba9876543210")
                    self.assertEqual(bits, {"bits": 64, "raw": "0xfedcba9876543210"})
                    self.assertIn(address, [t.get("callee") for t in main["line_map"] if t["text"] == "admission"])
                    member = next(t for t in shown["line_map"] if t["kind"] == "field" and t["text"] == "mode")
                    self.assertEqual((palette["types"][member["parent_ref"]]["name"], member["field_offset"]), ("Layer", 4))
                    literal = next(t for t in shown["line_map"] if t["text"] == "muted")
                    self.assertEqual(literal["scalar"], {"bits": 32, "raw": "0xfffffffd"})
                    self.assertEqual(palette["types"][literal["type_ref"]]["name"],
                                     palette["types"][next(m["ref"] for m in palette["types"][member["parent_ref"]]["members"]
                                                           if m["name"] == "mode")]["name"])
                    self.assertTrue(detail["cfg"]["edges"])
                    catalog = detail["type_info"]
                    self.assertFalse(catalog["partial"])
                    param = next(v for v in catalog["variables"] if v["role"] == "parameter")
                    self.assertEqual(param["source"], "imported")
                    target = catalog["types"][param["ref"]]["target"]
                    ticket = catalog["types"][target]
                    self.assertEqual((ticket["debug"], ticket["kind"], ticket["size"]), ("DWARF", "struct", 32))
                    self.assertEqual([(f["name"], f["offset"]) for f in ticket["members"]],
                                     [("adults", 0), ("children", 4), ("label", 6), ("next", 24)])
                    self.assertEqual(catalog["types"][ticket["members"][2]["ref"]]["count"], 18)
                    self.assertEqual(ticket["members"][-1]["ref"], param["ref"])
                    self.assertNotIn(str(home), json.dumps(catalog))
                    self.assertFalse(palette["partial"], palette)
                    self.assertNotIn(str(home), json.dumps(palette))
                    types = palette["types"]
                    layer = next(t for t in types if t["kind"] == "struct" and t["name"] == "Layer")
                    self.assertEqual((layer["debug"], layer["size"]), ("DWARF", 40))
                    self.assertEqual([(f["name"], f["offset"], f["size"]) for f in layer["members"]],
                                     [("tag", 0, 1), ("mode", 4, 4), ("grid", 8, 12), ("origin", 20, 4),
                                      ("scale", 24, 8), ("tone", 32, 1)])
                    self.assertEqual(layer["gaps"], [{"offset": 1, "size": 3}, {"offset": 33, "size": 7}])
                    fields = {f["name"]: types[f["ref"]] for f in layer["members"]}
                    mode = fields["mode"]
                    self.assertEqual(mode["kind"], "enum")
                    self.assertTrue(mode["signed"])
                    self.assertEqual({v["name"]: v["value"] for v in mode["values"]},
                                     {"muted": "-3", "vivid": "9"})
                    grid = fields["grid"]
                    row = types[grid["target"]]
                    self.assertEqual((grid["count"], grid["element_size"]), (2, 6))
                    self.assertEqual((row["count"], row["element_size"]), (3, 2))
                    self.assertFalse(types[row["target"]]["signed"])
                    point = fields["origin"]
                    self.assertEqual([(f["name"], f["offset"], types[f["ref"]]["signed"])
                                      for f in point["members"]], [("y", 0, True), ("x", 2, False)])
                    callback = types[fields["scale"]["target"]]
                    self.assertEqual((callback["kind"], callback["variadic"]), ("function", False))
                    self.assertFalse(types[callback["return_ref"]]["signed"])
                    self.assertEqual([types[p["ref"]]["signed"] for p in callback["parameters"]], [True, False])
                finally:
                    await engine.close()
                    for name in list(sys.modules):
                        if name == "_rmx_type_fixture" or name.startswith("_rmx_type_fixture."):
                            del sys.modules[name]


if __name__ == "__main__":
    unittest.main()
