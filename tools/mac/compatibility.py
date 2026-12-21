"""Compare the callable API surface of two local, trusted macOS builds.
Imports the bundled service in a temporary home without binding a port.
"""
import argparse
import json
from pathlib import Path
import re
import subprocess
import tempfile

SCRIPT = """
import json,sys
sys.path.insert(0,sys.argv[1])
from server import configure
configure(sys.argv[2])
from reversemaxxing.app import app
print(json.dumps(sorted(m+' '+r.path for r in app.routes if r.path.startswith('/api/')
                        for m in getattr(r,'methods',None) or ['WS'])))
"""


def routes(app):
    root = app.resolve() / "Contents/Resources"
    with tempfile.TemporaryDirectory(prefix="studio-routes-") as temp:
        return json.loads(subprocess.check_output(
            [root/"python/bin/python3.12","-IBS","-c",SCRIPT,root,temp],cwd=temp,
            env={"HOME":temp,"RMX_USER_HOME":temp,"PATH":"/usr/bin:/bin","LANG":"en_US.UTF-8"},
            timeout=45))


def normalize(route):
    return re.sub(r"\{[^}]+\}", "{}", route)


def compare(older, newer):
    old = routes(older)
    new = {normalize(row):row for row in routes(newer)}
    report = [(row,new.get(normalize(row))) for row in old]
    for key,target in report:
        print("+" if target else "-",key,("=> "+target if target and key!=target else ""))
    print(f"Matching routes {sum(bool(v) for k,v in report)}/{len(report)} (path and method only)")
    return report


def check_table(report, document):
    """Fail if an old method is omitted, duplicated or marked with the wrong availability."""
    actual = {old:bool(new) for old,new in report}
    entries = {}
    for row in document.read_text().splitlines():
        if not row.startswith("| "+chr(96)):
            continue
        cells = [cell.strip() for cell in row.strip("|").split("|")]
        route = cells[0].strip(chr(96))
        if not re.match(r"[A-Z]+ /api/", route):
            continue
        if len(cells)!=3 or cells[1] not in ("Нет","Частично","Есть") or not cells[2] or route in entries:
            raise ValueError(f"Invalid or duplicate row for {route}")
        entries[route] = cells[1]!="Нет"
    changes = sorted(row for row in set(actual)|set(entries) if actual.get(row)!=entries.get(row))
    if changes:
        raise ValueError(f"Update {document.name} for {changes}")
    print(f"Documented all {len(actual)} old methods and their availability")


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("old",type=Path)
    parser.add_argument("new",type=Path)
    parser.add_argument("--check",type=Path,metavar="PARITY.md")
    args = parser.parse_args()
    pairs = compare(args.old,args.new)
    if args.check:
        check_table(pairs,args.check)
