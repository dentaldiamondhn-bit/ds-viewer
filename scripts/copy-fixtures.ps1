# Read-only extraction of representative fixtures from the legacy DS Viewer tree.
# Never writes to the source; every copy is verified by MD5.
$ErrorActionPreference = 'Stop'

$src = 'C:\opencode\DS Viewer'
$dst = 'C:\opencode\DS-Viewer\fixtures'
$copied = 0

function Copy-Verified {
    param([string]$From, [string]$To)
    if (-not (Test-Path -LiteralPath $From -PathType Leaf)) {
        throw "Source fixture missing: $From"
    }
    $parent = Split-Path -Parent $To
    if (-not (Test-Path -LiteralPath $parent)) {
        New-Item -ItemType Directory -Path $parent -Force | Out-Null
    }
    Copy-Item -LiteralPath $From -Destination $To -Force
    $h1 = (Get-FileHash -LiteralPath $From -Algorithm MD5).Hash
    $h2 = (Get-FileHash -LiteralPath $To -Algorithm MD5).Hash
    if ($h1 -ne $h2) { throw "Hash mismatch copying $From -> $To" }
    $script:copied++
}

# --- database, config, reference ini ---
Copy-Verified "$src\Data\HData.db"        "$dst\HData.db"
Copy-Verified "$src\Profiles\template.ini" "$dst\template.ini"
Copy-Verified "$src\Languages\English.ini" "$dst\English.ini"

# --- raw sensor pair ---
Copy-Verified "$src\Temp\Sensor8.raw" "$dst\raw\Sensor8.raw"
Copy-Verified "$src\Images\243\352\243-352-2885.jpg" "$dst\raw\243-352-2885.jpg"

# --- one study per layout code, the deciduous case, and a soft-delete case ---
# `Missing` lists DB rows whose JPEG is absent on disk. These are intentional
# edge cases for the importer (stale DB rows) and must stay listed explicitly.
$studies = @(
    @{ P = 14;  S = 21;  Ids = @(133, 134) },                 # SAlignment 2  (1x2)
    @{ P = 16;  S = 24;  Ids = @(158, 159) },                 # SAlignment 4  (2x2)
    @{ P = 8;   S = 9;   Ids = @(60, 61) },                   # SAlignment 5  (1+4)
    @{ P = 27;  S = 39;  Ids = @(267, 268, 269, 270); Missing = @(267) },
    @{ P = 6;   S = 6;   Ids = @(45, 46, 47) },               # SAlignment 7  (+)
    @{ P = 3;   S = 3;   Ids = @(27..44); Missing = @(27, 34, 35, 36, 37, 38) },
    @{ P = 243; S = 352; Ids = @(2885) },                     # SAlignment 20 (raw pair)
    @{ P = 63;  S = 94;  Ids = @(1223) },                     # 21-char deciduous TLocation
    @{ P = 10;  S = 311; Ids = @(2555..2562) }                # 6 x .del + 2 x .jpg
)
$missing = @()

foreach ($study in $studies) {
    foreach ($id in $study.Ids) {
        $name = '{0}-{1}-{2}' -f $study.P, $study.S, $id
        $base = "$src\Images\$($study.P)\$($study.S)\$name.jpg"
        if (Test-Path -LiteralPath $base -PathType Leaf) {
            Copy-Verified $base "$dst\images\$($study.P)\$($study.S)\$name.jpg"
        } elseif (Test-Path -LiteralPath "$base.del" -PathType Leaf) {
            Copy-Verified "$base.del" "$dst\images\$($study.P)\$($study.S)\$name.jpg.del"
        } elseif ($study.ContainsKey('Missing') -and $study.Missing -contains $id) {
            $missing += "$name (DB row, no file)"
        } else {
            throw "Unexpected missing fixture file for image $id in study $($study.P)/$($study.S)"
        }
    }
}

Write-Host "Copied and verified $copied fixture files into $dst"
Write-Host "Intentional missing-file cases: $($missing.Count)"
$missing | ForEach-Object { Write-Host "  $_" }
