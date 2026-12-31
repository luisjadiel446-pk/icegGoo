"""Prepara el proyecto (job.json) para el .exe. No ejecuta nada de sus archivos."""
import json, pathlib, re, sys, zipfile
from PIL import Image

root = pathlib.Path(__file__).resolve().parent
job = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8"))


def safe(name):
    return (isinstance(name, str) and len(name) <= 80 and re.fullmatch(r"[\w. /-]+", name, re.ASCII)
            and all(part.strip() and not part.startswith(".") for part in name.split("/")))


if not safe(job["main"]) or job["main"] not in job["files"]:
    sys.exit("Falta el archivo principal")
if not re.fullmatch(r"app\.icegloo\.p[0-9a-f]{32}", job["package"]):
    sys.exit("Identificador no válido")

gen = root / "gen"
gen.mkdir(exist_ok=True)
with zipfile.ZipFile(gen / "site.zip", "w", zipfile.ZIP_DEFLATED) as site:
    for name, content in job["files"].items():
        if not safe(name) or not isinstance(content, str):
            sys.exit("Nombre de archivo no válido")
        site.writestr(name, content.encode("utf-8"))

# Las cadenas de JSON (con \uXXXX) también son cadenas válidas de C#.
text = lambda value: json.dumps(str(value))
title = re.sub(r"[\x00-\x1f]", " ", job["title"])
version = int(job["version_code"])
(gen / "AppInfo.cs").write_text(
    "using System.Reflection;\n"
    f"[assembly: AssemblyTitle({text(title)})]\n[assembly: AssemblyProduct({text(title)})]\n"
    "static class AppInfo\n{\n"
    f"    public const string Title = {text(title)};\n"
    f"    public const string Main = {text(job['main'])};\n"
    f"    public const string Id = {text(job['package'])};\n"
    f"    public const string Version = {text(version)};\n"
    "}\n", encoding="utf-8")

icon = gen / "icon.png"
source = icon if icon.exists() else root / "icon.png"
with Image.open(source, formats=["PNG"]) as image:
    image.convert("RGBA").resize((256, 256), Image.LANCZOS).save(
        gen / "app.ico", sizes=[(n, n) for n in (16, 32, 48, 64, 128, 256)])
