# SPDX-License-Identifier: MIT
"""Transient AMD64 program for a selected, independently checked ELF frame.

The engine receives only decoded runs. No other file contents, project state
or surrounding program symbols are available. Never enable auto-analysis.
"""
from .deep_engine import DeepReader
from .engine_worker import InvalidDocument, _start_jvm


def _runs(rows):
    runs = []
    for item in rows:
        address = int(item["address"], 16)
        if not runs or runs[-1][0] + len(runs[-1][1]) != address:
            runs.append((address, bytearray()))
        runs[-1][1].extend(bytes.fromhex(item["bytes"]))
    return runs


def _populate(view, packet):
    from ghidra.app.cmd.disassemble import DisassembleCommand
    from ghidra.program.model.address import AddressSet
    from ghidra.program.model.symbol import SourceType
    from java.io import ByteArrayInputStream
    from jpype import JByte, JArray
    import pyghidra

    program = view.program
    memory = program.getMemory()
    span = AddressSet()
    monitor = pyghidra.task_monitor(6)
    tx = program.startTransaction("Checked instruction runs")
    commit = False
    try:
        for number, (start, raw) in enumerate(_runs(packet["instructions"])):
            location = view._location(start)
            stream = ByteArrayInputStream(JArray(JByte)(bytes(raw)))
            block = memory.createInitializedBlock("code"+str(number), location, stream, len(raw), monitor, False)
            block.setExecute(True)
            block.setWrite(False)
            span.addRange(location, block.getEnd())
        entry = view._location(int(packet["address"], 16))
        command = DisassembleCommand(entry, span, True)
        command.enableCodeAnalysis(False)
        if not command.applyTo(program, monitor):
            raise InvalidDocument("No independent listing for this frame.")
        function = program.getFunctionManager().createFunction(
            "fragment_"+packet["rva"][2:], entry, span, SourceType.ANALYSIS)
        seen, _, clipped = view._listing(function)
        if clipped or [{"address": row["address"], "bytes": row["bytes"]} for row in seen] != packet["instructions"]:
            raise InvalidDocument("Instruction boundaries differ from the stored preview.")
        commit = True
    finally:
        program.endTransaction(tx, commit)
        monitor.cancel()


def render(packet):
    _start_jvm()
    from ghidra.program.database import ProgramDB
    from ghidra.program.model.lang import CompilerSpecID, LanguageID
    from ghidra.program.util import DefaultLanguageService
    from java.lang import Object

    owner = Object()
    service = DefaultLanguageService.getLanguageService()
    language = service.getLanguage(LanguageID("x86:LE:64:default"))
    compiler = language.getCompilerSpecByID(CompilerSpecID("gcc"))
    view = DeepReader()
    program = ProgramDB("scope", language, compiler, owner)
    try:
        view.program = program
        view.base = int(packet["imagebase"], 16)
        view.space = program.getAddressFactory().getDefaultAddressSpace()
        _populate(view, packet)
        result = view._body(packet["rva"])
        # Exclude inferred declarations and data-flow results from this view.
        return {key: result[key] for key in (
            "rva", "address", "imagebase", "status", "pseudocode", "instructions", "line_map",
            "skipped_lines", "clipped", "listing_clipped", "evidence_limits") if key in result}
    finally:
        try:
            view.close()
        finally:
            program.release(owner)
