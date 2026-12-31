"""Build the desktop VS Code extension using only Python's standard library."""
import json
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile
from xml.sax.saxutils import escape

root = Path(__file__).resolve().parent.parent
extension = root / "editor" / "vscode"
manifest = json.loads((extension / "package.json").read_text())
target = Path(sys.argv[1]) if len(sys.argv) > 1 else root / "romeo-language.vsix"
name, publisher, version = (escape(manifest[k]) for k in ("name", "publisher", "version"))
vsix_manifest = f"""<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
  <Metadata>
    <Identity Language="en-US" Id="{name}" Version="{version}" Publisher="{publisher}"/>
    <DisplayName>Romeo Language</DisplayName>
    <Description xml:space="preserve">Romeo language support</Description>
    <Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="{escape(manifest['engines']['vscode'])}"/></Properties>
  </Metadata>
  <Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation>
  <Dependencies/>
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/>
  </Assets>
</PackageManifest>"""
content_types = """<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="json" ContentType="application/json"/>
  <Default Extension="js" ContentType="application/javascript"/>
  <Default Extension="cjs" ContentType="application/javascript"/>
  <Default Extension="md" ContentType="text/markdown"/>
  <Default Extension="vsixmanifest" ContentType="text/xml"/>
</Types>"""
with ZipFile(target, "w", ZIP_DEFLATED) as archive:
    archive.writestr("[Content_Types].xml", content_types)
    archive.writestr("extension.vsixmanifest", vsix_manifest)
    for file in sorted(extension.rglob("*")):
        if file.is_file():
            archive.write(file, "extension/" + file.relative_to(extension).as_posix())
    archive.writestr("extension/compiler/package.json", '{"type":"module"}')
    for file in sorted((root / "packages").rglob("*")):
        if file.is_file():
            archive.write(file, "extension/compiler/packages/" + file.relative_to(root / "packages").as_posix())
    for file in sorted((root / "src").glob("*.js")):
        archive.write(file, "extension/compiler/src/" + file.name)
    archive.write(root / "integrations/python/romeo_lang/call_worker.py",
                  "extension/compiler/integrations/python/romeo_lang/call_worker.py")
print(target)
