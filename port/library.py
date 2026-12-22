"""Read existing ReverseMaxxing 1.4 cache files without renaming or rewriting them."""
from functools import lru_cache
import json
import re

# Published cache filenames from build 8. All new writes use the current schema.
_PREVIOUS = {
    'metadata': '84d15be4e6088845a85bc9d159863db22f6aa9e7002740239def8b5ea8d15cf9.json',
    'functions': '8365d2f50399c62ca5358cbd3e19643f11077cf42596de3e7f4dbdb0b5b847ec.json',
    'guide:1:graph': '12c030abbbd389d879de2f14b3fb98638daecdcda44c13cb6f439f4b2b819735.json',
    'callgraph': '81a6dcdf2caea2adfbeed08b6936a2c3919f8b0c9988b7f3f35ced1e6226fa4f.json',
}


@lru_cache(maxsize=8)
def _address_index(folder):
    # Both detail and chat caches refer to the same address. Index them separately.
    records = {}
    for path in folder.glob('*.json'):
        if path.name in _PREVIOUS.values() or path.is_symlink() or not path.is_file():
            continue
        try:
            item = json.loads(path.read_bytes())
        except (OSError, ValueError, RecursionError):
            continue
        if not isinstance(item, dict) or not isinstance(item.get('address'), str):
            continue
        if 'code' in item and 'clipped' in item:
            records['guide:1:source:' + item['address']] = path
        elif 'pseudocode' in item and 'instructions' in item:
            records['function:clang-variables-v3:' + item['address']] = path
    return records


def previous_entry(folder, key):
    if folder.is_symlink():
        return None
    if key in _PREVIOUS:
        path = folder / _PREVIOUS[key]
    elif (re.fullmatch(r'(?:function:clang-variables-v3|guide:1:source):0x[0-9a-fA-F]+', key)
          and (folder / _PREVIOUS['functions']).is_file()):
        path = _address_index(folder).get(key)
    else:
        return None
    return path if path and not path.is_symlink() and path.is_file() else None
