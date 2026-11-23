# Read-only staging of the full DS Viewer source tree for the importer.
# Source files are only ever read/copied; every copy is verified by MD5.
$ErrorActionPreference = 'Stop'

$src = 'C:\opencode\DS Viewer'
$srcDb = Join-Path $src 'Data\HData.db'
$srcImages = Join-Path $src 'Images'
$dst = Join-Path (Split-Path -Parent $PSScriptRoot) 'staging'
$dstDb = Join-Path $dst 'HData.db'
$dstImages = Join-Path $dst 'images'

# Defensive guard: staging must never point back into the read-only source tree.
$srcPrefix = $src.TrimEnd('\') + '\'
if ($dst.StartsWith($srcPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing to stage inside the read-only source tree: $dst"
}

foreach ($required in @($srcDb, $srcImages)) {
    if (-not (Test-Path -LiteralPath $required)) {
        throw "Source missing: $required"
    }
}

$script:copied = 0
$script:bytes = 0

function Copy-Verified {
    param([string]$From, [string]$To)

    $parent = Split-Path -Parent $To
    if (-not (Test-Path -LiteralPath $parent -PathType Container)) {
        New-Item -ItemType Directory -Path $parent -Force | Out-Null
    }
    Copy-Item -LiteralPath $From -Destination $To -Force
    $sourceHash = (Get-FileHash -LiteralPath $From -Algorithm MD5).Hash
    $targetHash = (Get-FileHash -LiteralPath $To -Algorithm MD5).Hash
    if ($sourceHash -ne $targetHash) {
        throw "Hash mismatch copying $From -> $To"
    }
    $script:copied++
    $script:bytes += (Get-Item -LiteralPath $To).Length
}

Copy-Verified -From $srcDb -To $dstDb

$imagesRoot = (Resolve-Path -LiteralPath $srcImages).ProviderPath.TrimEnd('\')
$imageFiles = @(Get-ChildItem -LiteralPath $imagesRoot -Recurse -File)
foreach ($file in $imageFiles) {
    $relative = $file.FullName.Substring($imagesRoot.Length).TrimStart('\')
    Copy-Verified -From $file.FullName -To (Join-Path $dstImages $relative)
}

$expectedFiles = $imageFiles.Count + 1
$imageBytes = [long]($imageFiles | Measure-Object -Property Length -Sum).Sum
$dbBytes = (Get-Item -LiteralPath $srcDb).Length
$expectedBytes = $imageBytes + $dbBytes
if ($script:copied -ne $expectedFiles -or $script:bytes -ne $expectedBytes) {
    throw "Staging count/bytes mismatch: copied $script:copied/$expectedFiles files, $script:bytes/$expectedBytes bytes"
}

Write-Host ('Staged {0} files ({1} images + HData.db), {2} bytes into {3}' -f $script:copied, $imageFiles.Count, $script:bytes, $dst)
Write-Host ('Image bytes: {0}; HData.db bytes: {1}' -f $imageBytes, $dbBytes)
