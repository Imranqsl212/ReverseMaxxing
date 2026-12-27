"""Build the public teaching example only. Run in a clean directory on macOS or Linux."""
import csv
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import tempfile

system = platform.system()
if system not in ("Darwin", "Linux"):
    raise SystemExit("This fixture needs macOS or Linux and a C compiler.")
cc = shutil.which("cc")
if not cc:
    raise SystemExit("C compiler cc not found.")
out = Path("thumbnail-demo").resolve()
out.mkdir(exist_ok=False)
inputs = out / "inputs"
truth = out / "oracle"
truth.mkdir()
mac = system == "Darwin"
lib = "libsize.dylib" if mac else "libsize.so"
run_env = {k: v for k, v in os.environ.items()
           if not k.startswith(("DYLD_", "LD_"))}
body = """#include <stdint.h>
uint32_t output_width(uint32_t w) {
    return (3u * w + BIAS) / 4u;
}
"""
main = r"""#include <stdio.h>
#include <stdint.h>
extern uint32_t output_width(uint32_t);
int main(void) {
    for (unsigned w = 8; w <= 255; ++w) {
        printf("%u,%u\n", w, (unsigned)output_width(w));
    }
    return 0;
}
"""
def digest(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()

meta = {"os": system, "arch": platform.machine(),
        "compiler": subprocess.check_output([cc, "--version"], text=True).splitlines()[0],
        "variants": {}}
values = {}
with tempfile.TemporaryDirectory(dir=out) as temp:
    src = Path(temp)
    (src/"main.c").write_text(main)
    (src/"size.c").write_text(body)
    for label, opt, bias in [("A", "-O0", 0), ("A_prime", "-O2", 0), ("B", "-O2", 2)]:
        work = inputs / label
        work.mkdir(parents=True)
        library = (["-dynamiclib", "-Wl,-install_name,@rpath/" + lib] if mac
                   else ["-shared", "-Wl,-soname," + lib])
        rpath = "@loader_path" if mac else "$ORIGIN"
        cmds = [[cc, "-std=c11", opt, "-fPIC", *library, "-DBIAS=" + str(bias) + "u",
                 str(src/"size.c"), "-o", lib],
                [cc, "-std=c11", "-O2", str(src/"main.c"), "-L.", "-lsize",
                 "-Wl,-rpath," + rpath, "-o", "thumbnail"]]
        for cmd in cmds:
            subprocess.run(cmd, cwd=work, env=run_env, check=True, timeout=60)
        data = subprocess.check_output([str(work/"thumbnail")], cwd=work, env=run_env,
                                       text=True, timeout=10)
        pairs = [(int(w), int(y)) for w, y in csv.reader(data.splitlines())]
        if pairs != [(w, (3*w + bias)//4) for w in range(8, 256)]:
            raise SystemExit(f"Inconsistent output for {label}")
        (truth/(label + ".csv")).write_text("input,output\n" + data)
        values[label] = dict(pairs)
        meta["variants"][label] = {"opt": opt, "bias": bias,
            "files": {f: digest(work/f) for f in ("thumbnail", lib)}}
if values["A"] != values["A_prime"]:
    raise SystemExit("Recompilation changed output.")
diff = [w for w in values["A"] if values["A"][w] != values["B"][w]]
if len(diff) != 124 or diff[0] != 9:
    raise SystemExit("Unexpected difference set.")
if digest(inputs/"A"/lib) == digest(inputs/"A_prime"/lib):
    raise SystemExit("A and A_prime produced the same library. Pick a different compiler.")
meta.update({"tested": 248, "different": len(diff), "first": diff[0]})
(truth/"metadata.json").write_text(json.dumps(meta, indent=2) + "\n")
print("A/A_prime: 248 equal. A/B: 124 different. First difference: 9 -> 6 vs 7.")
print("Analyze inputs only. Use oracle for scoring after saving predictions.")
