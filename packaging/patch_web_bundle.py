"""Patch a bundled web server for Node SEA path execution.

The source server uses import.meta.url to locate dist/ and the project root.
Node SEA runs CJS, where import.meta is unavailable. This patch is build-time
only; domain source is untouched.
"""
from pathlib import Path
import sys

path = Path(sys.argv[1])
text = path.read_text(encoding="utf-8")
replacements = {
    "var import_meta = {};":
        "var import_meta = { url: require('node:url').pathToFileURL(process.execPath).href };",
    '(0, import_node_url.fileURLToPath)(new URL("./dist", import_meta.url))':
        'require("node:path").join(require("node:path").dirname(process.execPath), "dist")',
    '(0, import_node_url.fileURLToPath)(new URL("../../", import_meta.url))':
        'require("node:path").dirname(process.execPath)',
}
for old, new in replacements.items():
    if old not in text:
        raise SystemExit(f"pattern not found: {old}")
    text = text.replace(old, new, 1)
path.write_text(text, encoding="utf-8", newline="\n")
print(path)
