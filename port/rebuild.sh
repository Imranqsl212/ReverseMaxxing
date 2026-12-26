#!/bin/bash
# A clean, local build never replaces the working application, downloads user data
# or contacts a signing/notary service. Prefer the pinned offline inputs.
set -euo pipefail
umask 022
export PYTHONDONTWRITEBYTECODE=1 PYTHONHASHSEED=0 SOURCE_DATE_EPOCH=1704067200 TZ=UTC
export LC_ALL=en_US.UTF-8
root=$(cd "$(dirname "$0")/.." && pwd)
source_path=
destination=
gui=1
compact=0
engine122=
gnu_demanglers=0
while [ "$#" -gt 0 ]; do
    case "$1" in
        --output) destination=${2:?missing output directory}; shift 2 ;;
        --headless) gui=0; shift ;;
        --compact) compact=1; shift ;;
        --engine-122) engine122=${2:?missing upstream archive directory}; shift 2 ;;
        --gnu-demanglers) gnu_demanglers=1; shift ;;
        --help|-h)
            echo 'Usage: bash port/rebuild.sh [inputs.zip | Ghidra-folder] [--output NEW_FOLDER] [--headless] [--compact] [--engine-122 ARCHIVE_DIRECTORY [--gnu-demanglers]]'
            exit 0 ;;
        -*) echo "Unknown option $1" >&2; exit 2 ;;
        *) test -z "$source_path" || { echo 'Specify only one input.' >&2; exit 2; }
           source_path=$1; shift ;;
    esac
done
if [[ "$gnu_demanglers" = 1 && -z "$engine122" ]]; then
    echo 'The optional GNU helper pair requires --engine-122 ARCHIVE_DIRECTORY.' >&2
    exit 2
fi
if [ -z "$source_path" ]; then
    for candidate in "$root/ReverseMaxxing-macOS-inputs.zip" "$root/build/independent/1.6.0-build15/ReverseMaxxing-macOS-inputs.zip" "$root/build/independent/ReverseMaxxing-macOS-inputs.zip" "$root/build/ghidra-12.1.4"; do
        if test -e "$candidate"; then source_path=$candidate; break; fi
    done
fi
if [ -z "$source_path" ] || ! test -e "$source_path"; then
    echo 'Supply the pinned macOS inputs ZIP or prepared Ghidra directory. See docs/BUILD.md.' >&2
    exit 2
fi
test "$(uname -s)-$(uname -m)" = Darwin-arm64 || { echo 'Build on macOS arm64.' >&2; exit 2; }
for tool in python3 xcrun node lld-link ld.lld; do
    command -v "$tool" >/dev/null || { echo "Missing $tool. See docs/BUILD.md." >&2; exit 2; }
done
python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else "Python 3.11+ required for the builder")'
node -e 'if (Number(process.versions.node.split(".")[0]) < 22) throw Error("Node.js 22+ required for the builder")'
# Swift 6.0.3 can trap before reading any inputs when TMPDIR includes
# non-ASCII bytes. Keep the source, home, kit and destination paths intact.
if ! python3 -c 'import os,sys; sys.exit(not os.environ.get("TMPDIR","").isascii())'; then
    swift_temp=$(/usr/bin/mktemp -d /private/tmp/ReverseMaxxing-swift.XXXXXXXX)
    readonly swift_temp
    trap 'python3 -IB -c "import shutil,sys; shutil.rmtree(sys.argv[1])" "$swift_temp"' EXIT
    export TMPDIR="$swift_temp/"
    echo 'Using a private temporary directory for the Swift tools.'
fi
source_path=$(python3 -c 'from pathlib import Path; import sys; print(Path(sys.argv[1]).resolve(strict=True))' "$source_path")
editor_source=${RMX_EDITOR_INPUTS:-"$(dirname "$source_path")/ReverseMaxxing-editor-inputs.zip"}
if ! test -f "$editor_source"; then
    echo 'Supply ReverseMaxxing-editor-inputs.zip next to the base kit or set RMX_EDITOR_INPUTS. See docs/BUILD.md.' >&2
    exit 2
fi
editor_source=$(python3 -c 'from pathlib import Path; import sys; print(Path(sys.argv[1]).resolve(strict=True))' "$editor_source")
decoder_source=
if [[ -n "$engine122" ]]; then
    engine122=$(python3 -c 'from pathlib import Path; import sys; print(Path(sys.argv[1]).resolve(strict=True))' "$engine122")
    test -f "$source_path" || { echo 'Use a locked base ZIP with --engine-122.' >&2; exit 2; }
fi
if [[ -n "${RMX_CAPSTONE_WHEEL:-}" ]]; then
    decoder_source=$(python3 -c 'from pathlib import Path; import sys; print(Path(sys.argv[1]).absolute())' "$RMX_CAPSTONE_WHEEL")
fi
if [ -n "$destination" ]; then
    python3 -c 'from pathlib import Path; import sys
dest = Path(sys.argv[1]).resolve()
if any(dest.is_relative_to(Path(p).resolve()) for p in sys.argv[2:]):
    sys.exit("Choose a build folder outside the source inputs")' "$destination" "$root/port" "$root/tools/mac" "$source_path"
    mkdir -p "$(dirname "$destination")"
    mkdir "$destination"
    target=$(cd "$destination" && pwd)
else
    mkdir -p "$root/build"
    target=$(mktemp -d "$root/build/rebuild.XXXXXX")
fi
printf 'Building ReverseMaxxing in %s\n' "$target"
mkdir -p "$target/tools"
cp -R "$root/port" "$root/shared" "$target/"
mkdir -p "$target/portable/web"
cp "$root/portable/web/build-review.js" "$target/portable/web/"
cp "$root/LICENSE" "$root/NOTICE.md" "$root/PRIVACY.md" "$target/"
cp -R "$root/tools/mac" "$target/tools/"
cd "$target"
if test -f "$source_path"; then
    # Check the complete compressed snapshot before unpacking or running any part of it.
    python3 -B tools/mac/inputs.py restore "$source_path" build
    if [[ -n "$engine122" ]]; then
        python3 -B tools/mac/engine122.py "$engine122" build/engine122
        mkdir -p ReverseMaxxing.app/Contents/Resources
        mv build/engine122/engines build/engine122/jre ReverseMaxxing.app/Contents/Resources/
        mv build/engine122/cpp build/cpp
        if [[ "$gnu_demanglers" = 1 ]]; then
            python3 -IBS tools/mac/gnu.py build "$engine122/ghidra_12.2_PUBLIC_20261016.zip" build/gnu
        fi
    else
        python3 -B port/unpack.py "$target/build/engine"
        mv build/jre ReverseMaxxing.app/Contents/Resources/jre
    fi
else
    # Maintainer bootstrap. This path requires the registries, uv and JDK 21.
    python3 -B port/unpack.py "$source_path"
    cp port/package*.json build/
    npm ci --prefix build --ignore-scripts --no-audit --no-fund
    uv python install --cache-dir "$root/build/uv-cache" --install-dir build/runtime --no-bin 3.12.15
    runtime=build/runtime/cpython-3.12-macos-aarch64-none/bin/python3.12
    uv pip install --cache-dir "$root/build/uv-cache" --python "$runtime" --target build/packages \
      --only-binary=:all: --no-deps -r port/requirements.txt build/pyghidra-3.1.0-py3-none-any.whl
    python3 -B tools/mac/inputs.py jre ReverseMaxxing.app/Contents/Resources/jre
fi
python3 -B tools/mac/editor_inputs.py restore "$editor_source" build/editor-inputs
python3 -B port/icon.py
python3 -B port/decompiler.py
python3 -B port/independent/stage.py
if [[ -n "$decoder_source" ]]; then
    python3 -B tools/mac/decoder.py "$decoder_source" ReverseMaxxing.app
fi
if [[ "$gnu_demanglers" = 1 ]]; then
    python3 -IBS tools/mac/gnu.py install build/gnu ReverseMaxxing.app --sign
fi
python3 -B tools/mac/notices.py ReverseMaxxing.app
bash port/compile.sh
# All inputs under this build/ were produced above, inside the new target.
# Preserve applications, archives, source snapshots and diagnostic fixtures.
if [ "$compact" = 1 ]; then
    python3 -B - "$target" <<'PY'
import sys
from pathlib import Path
import shutil

staging = Path.cwd() / "build"
if Path(sys.argv[1]).resolve(strict=True) != Path.cwd() or staging.resolve(strict=True) != staging:
    raise SystemExit("Unexpected build directory")
for name in ("engine", "runtime", "packages", "node_modules", "editor-inputs", "module-cache", "cpp", "obj"):
    scratch = staging / name
    if scratch.is_symlink():
        raise SystemExit("Unexpected symbolic link in the compiler work area")
    if scratch.is_dir():
        shutil.rmtree(scratch)
print("Released temporary copies of build inputs and compiler caches")
PY
fi
node --test tools/mac/example_test.cjs
node port/bridge_test.cjs ReverseMaxxing.app
python3 -B port/check_app.py ReverseMaxxing.app
if [ "$gui" = 1 ]; then
    ReverseMaxxing.app/Contents/MacOS/ReverseMaxxing --self-check
fi
if test -f "$source_path"; then
    python3 -B tools/mac/dependencies.py verify ReverseMaxxing.app --inputs "$source_path"
else
    python3 -B tools/mac/dependencies.py verify ReverseMaxxing.app
fi
bash port/package.sh
printf 'Built and checked %s/ReverseMaxxing.app\n' "$target"
