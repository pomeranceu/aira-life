# Downloads the pinned browser libraries for the P1 viewer into prototypes/p1-vrm/vendor (not in git).
# Each tarball is checked against the sha512 integrity the npm registry publishes for that version.
# The final app will use npm + package-lock.json; P1 runs without Node.js on purpose.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$vendor = Join-Path $root 'vendor'
$tmp = Join-Path $root '.vendor-download'
New-Item -ItemType Directory -Force $vendor, $tmp | Out-Null

$packages = @(
    @{ name = 'three'; version = '0.185.1' },
    @{ name = '@pixiv/three-vrm'; version = '3.5.5' },
    @{ name = '@pixiv/three-vrm-animation'; version = '3.5.5' },
    # P3: lip-sync from audio (MFCC vowel matching, port of uLipSync). MIT, no dependencies.
    @{ name = 'wlipsync'; version = '1.3.1' }
)

foreach ($p in $packages) {
    $meta = Invoke-RestMethod "https://registry.npmjs.org/$($p.name)/$($p.version)"
    $url = $meta.dist.tarball
    $integrity = $meta.dist.integrity
    if (-not $integrity.StartsWith('sha512-')) { throw "no sha512 integrity for $($p.name)" }
    $file = Join-Path $tmp ((Split-Path -Leaf $url))
    Invoke-WebRequest -UseBasicParsing $url -OutFile $file
    $hash = [Convert]::ToBase64String([Security.Cryptography.SHA512]::Create().ComputeHash([IO.File]::ReadAllBytes($file)))
    if ("sha512-$hash" -ne $integrity) { throw "integrity mismatch for $($p.name)" }
    $dest = Join-Path $vendor ($p.name -replace '@pixiv/', 'pixiv-')
    if (Test-Path $dest) { Remove-Item -Recurse -Force $dest }
    New-Item -ItemType Directory -Force $dest | Out-Null
    tar -xzf $file -C $dest --strip-components=1
    "{0}@{1} ok ({2:N1} MB)" -f $p.name, $p.version, ((Get-Item $file).Length / 1MB)
}
Remove-Item -Recurse -Force $tmp
