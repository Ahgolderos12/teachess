// Compile a folder of Python files with the Python of the browser, which then starts sooner.
// Usage: node compile_python.mjs <pyodide> <folder> <result.zip>
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [pyodidePath, folder, result] = process.argv.slice(2).map((path) => resolve(path));
const { loadPyodide } = await import(pathToFileURL(join(pyodidePath, "pyodide.mjs")).href);
const python = await loadPyodide();

for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
  const path = join(entry.parentPath, entry.name);
  const target = `/site/${relative(folder, path).replaceAll("\\", "/")}`; // Windows
  if (entry.isDirectory()) python.FS.mkdirTree(target);
  else {
    python.FS.mkdirTree(target.slice(0, target.lastIndexOf("/")));
    python.FS.writeFile(target, new Uint8Array(readFileSync(path)));
  }
}
await python.runPythonAsync(`
import compileall, zipfile
from pathlib import Path
from py_compile import PycInvalidationMode

site = Path("/site")
READS_ITSELF = {"anyio"}  # it looks in its own source for what to load
# Compiled beside its source and never checked against it: the source is left out.
for package in site.iterdir():
    keep = package.name in READS_ITSELF
    if package.is_dir() and not compileall.compile_dir(
        package,
        quiet=1,
        legacy=not keep,
        stripdir="/site",
        invalidation_mode=PycInvalidationMode.UNCHECKED_HASH,
    ):
        raise SystemExit("Hay archivos de Python que no compilan.")
    if package.is_dir() and not keep:
        for source in package.rglob("*.py"):
            source.unlink()
with zipfile.ZipFile("/result.zip", "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
    for path in sorted(site.rglob("*")):
        if path.is_file():
            info = zipfile.ZipInfo(str(path.relative_to(site)))  # no dates: same input, same file
            info.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(info, path.read_bytes())
`);
mkdirSync(join(result, ".."), { recursive: true });
writeFileSync(result, python.FS.readFile("/result.zip"));
