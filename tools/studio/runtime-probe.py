"""Isolated CI control on the installed, bundled ticket example only."""
import hashlib
import os
from pathlib import Path
import sys
import tempfile
import traceback

def report(*fields):
    print("PROBE", *fields, flush=True)

try:
    resources = Path(sys.argv[1])
    sys.path.insert(0, str(resources))
    import server
    server.configure(sys.argv[2])
    bindir = os.add_dll_directory(os.path.join(os.environ["JAVA_HOME"], "bin"))
    report("python", sys.version.split()[0], "bits", 64 if sys.maxsize > 2**32 else 32)
    import lief
    import jpype
    import pyghidra
    from reversemaxxing import engine_worker as worker
    sample = resources / "examples" / "tickets"
    data = sample.read_bytes()
    assert hashlib.sha256(data).hexdigest() == "103c0c272451885478a377789c9978b61b3f7285faeec46b76c26097d61c592d"
    report("imports-ok", lief.__version__, jpype.__version__)
    root = Path(tempfile.gettempdir())
    os.environ.update(HOME=str(root), TMPDIR=str(root))
    test = root / "example"
    test.write_bytes(data)
    lief.logging.disable()
    report("ascii-temp", str(test).isascii(), "file", bool(lief.parse(str(test))), "bytes", bool(lief.parse(data)))
    report("metadata")
    worker._metadata(test)
    report("java")
    worker._start_jvm()
    report("java-ok", jpype.getJVMVersion())
    doc = worker.Document()
    report("load")
    try:
        doc.load(str(sample), hashlib.sha256(data).hexdigest())
        report("load-ok")
    finally:
        doc.close()
except BaseException as error:
    report("exception", type(error).__name__)
    for frame in traceback.extract_tb(error.__traceback__):
        report("frame", Path(frame.filename).name, frame.name, frame.lineno)
    sys.exit(1)
