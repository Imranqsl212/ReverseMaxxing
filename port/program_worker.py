"""Small, read-only views exported from ReverseMaxxing's existing Ghidra session."""
def read_program_part(program, decompiler, addresses, bodies, *, line_map=False, describe=None):
    import pyghidra
    from .engine_worker import address
    factory = program.getAddressFactory()
    manager = program.getFunctionManager()
    rows = []
    for key in addresses:
        row = {"address": key}
        rows.append(row)
        try:
            fn = manager.getFunctionAt(factory.getAddress(key.removeprefix('0x')))
            if not fn:
                row["missing"] = True
                continue
            if bodies:
                timeout = 45 if line_map else 6
                result = decompiler.decompileFunction(fn, timeout, pyghidra.task_monitor(timeout+1))
                if result and result.decompileCompleted() and result.getDecompiledFunction():
                    code = str(result.getDecompiledFunction().getC()).replace("\r\n","\n")
                    row.update(code=code[:100000], clipped=len(code)>100000)
                    if describe is not None:
                        try:
                            row.update(describe(result.getHighFunction()))
                        except Exception:
                            row["details_clipped"] = True
                    if line_map and not row["clipped"]:
                        from .listing import code_tokens
                        markup = result.getCCodeMarkup()
                        if markup is not None:
                            try:
                                row["line_map"], row["skipped_lines"] = code_tokens(fn, markup, code)
                            except Exception:
                                # A rendering mismatch cannot invalidate otherwise readable text.
                                row["line_map"], row["skipped_lines"] = [], len(code.splitlines())
                else:
                    row["missing"] = True
            else:
                called = fn.getCalledFunctions(pyghidra.task_monitor(4))
                row["calls"] = sorted({address(f.getEntryPoint()) for f in called if not f.isExternal()})
                row["imports"] = sorted({str(f.getName())[:128] for f in called if f.isExternal()})
        except Exception:
            row["missing"] = True
    return rows
