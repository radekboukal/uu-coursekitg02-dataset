$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = Split-Path $PSScriptRoot
$target = Join-Path $root 'coursekitg02-export.zip'
$temporary = "$target.$([guid]::NewGuid()).tmp"
$files = [ordered]@{
    'Export-Windows.cmd' = 'packaging/Export-Windows.cmd'
    'Export-macOS.command' = 'packaging/Export-macOS.command'
    'tools/export-coursekitg02-dataset.mjs' = 'export-coursekitg02-dataset.mjs'
    'tools/plus4u-login.mjs' = 'plus4u-login.mjs'
    'tools/potapec-coursekitg02.user.js' = 'potapec-coursekitg02.user.js'
    'tools/README.md' = 'README.md'
}
$zip = [IO.Compression.ZipFile]::Open($temporary, 'Create')
try {
    foreach ($name in $files.Keys) {
        $content = [IO.File]::ReadAllText((Join-Path $root $files[$name])).Replace("`r`n", "`n")
        if ($name.EndsWith('.cmd')) { $content = $content.Replace("`n", "`r`n") }
        $entry = $zip.CreateEntry($name)
        if ($name.EndsWith('.command')) { $entry.ExternalAttributes = 0x81ED0000 }
        $stream = $entry.Open()
        try {
            $bytes = [Text.Encoding]::UTF8.GetBytes($content)
            $stream.Write($bytes, 0, $bytes.Length)
        } finally { $stream.Dispose() }
    }
} finally { $zip.Dispose() }
# Mark the ZIP creator as Unix so macOS honors the executable bit.
$bytes = [IO.File]::ReadAllBytes($temporary)
$offset = [BitConverter]::ToUInt32($bytes, $bytes.Length - 6)
foreach ($name in $files.Keys) {
    if ([BitConverter]::ToUInt32($bytes, $offset) -ne 0x02014b50) { throw 'Invalid ZIP directory' }
    $bytes[$offset + 5] = 3
    $offset += 46 + [BitConverter]::ToUInt16($bytes, $offset + 28) + [BitConverter]::ToUInt16($bytes, $offset + 30) + [BitConverter]::ToUInt16($bytes, $offset + 32)
}
[IO.File]::WriteAllBytes($temporary, $bytes)
Move-Item -LiteralPath $temporary -Destination $target -Force
