$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
$lmBin = $env:LLVM_MINGW_BIN
if (-not $lmBin) {
    $lm = Get-ChildItem "$env:USERPROFILE\Downloads" -Directory -Recurse -Depth 3 -Filter "llvm-mingw-*" -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($lm) { $lmBin = "$($lm.FullName)\bin" }
}

$useGnullvm = -not (Get-Command link.exe -ErrorAction SilentlyContinue)
$toolchainArgs = @()
if ($useGnullvm -and $lmBin -and (Test-Path $lmBin)) {
    Write-Host "[CodexAgy] Using portable llvm-mingw + stable-x86_64-pc-windows-gnullvm"
    $env:PATH = "$lmBin;$env:PATH"
    $env:RUSTUP_TOOLCHAIN = "stable-x86_64-pc-windows-gnullvm"
    $toolchainArgs = @("+stable-x86_64-pc-windows-gnullvm")
}

Set-Location $root
Write-Host "[CodexAgy] 1/5 Generating Tauri icons (PNG + ICO + ICNS)..."
node scripts/generate-icons.mjs

Write-Host "[CodexAgy] 2/5 Building frontend (tsc + vite)..."
npm.cmd run build

Write-Host "[CodexAgy] 3/5 Running Rust unit tests..."
Set-Location "$root\src-tauri"
& cargo @toolchainArgs test

Write-Host "[CodexAgy] 4/5 Building Release binary + Windows NSIS setup installer..."
Set-Location $root
$wv = Get-ChildItem "$env:USERPROFILE\.cargo\registry\src\*\webview2-com-sys-*\x64\WebView2Loader.dll" -ErrorAction SilentlyContinue | Select-Object -First 1
$relDir = "$root\src-tauri\target\release"
New-Item -ItemType Directory -Force $relDir | Out-Null
if ($wv) {
    Copy-Item $wv.FullName "$relDir\WebView2Loader.dll" -Force
}

if ($useGnullvm -and $wv) {
    $overridePath = "$relDir\gnullvm-bundle.json"
    [System.IO.File]::WriteAllText(
        $overridePath,
        '{"bundle":{"resources":{"target/release/WebView2Loader.dll":"WebView2Loader.dll"}}}'
    )
    & "$root\node_modules\.bin\tauri.cmd" build --bundles nsis -c $overridePath
} else {
    & "$root\node_modules\.bin\tauri.cmd" build --bundles nsis
}

Write-Host "[CodexAgy] 5/5 Assembling release-windows (Setup + Portable)..."
$outDir = "$root\release-windows"
New-Item -ItemType Directory -Force $outDir | Out-Null
Remove-Item "$outDir\CodexAgy.old.exe" -Force -ErrorAction SilentlyContinue
Get-Process CodexAgy -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 400

if (Test-Path "$outDir\CodexAgy.exe") {
    try {
        Copy-Item "$relDir\codex-agy.exe" "$outDir\CodexAgy.exe" -Force -ErrorAction Stop
    } catch {
        Move-Item "$outDir\CodexAgy.exe" "$outDir\CodexAgy.old.exe" -Force
        Copy-Item "$relDir\codex-agy.exe" "$outDir\CodexAgy.exe" -Force
    }
} else {
    Copy-Item "$relDir\codex-agy.exe" "$outDir\CodexAgy.exe" -Force
}

if ($wv) {
    Copy-Item $wv.FullName "$outDir\WebView2Loader.dll" -Force
}

Remove-Item "$outDir\*-setup.exe" -Force -ErrorAction SilentlyContinue
$nsisFiles = Get-ChildItem "$relDir\bundle\nsis\*-setup.exe" -ErrorAction SilentlyContinue
foreach ($f in $nsisFiles) {
    Copy-Item $f.FullName (Join-Path $outDir $f.Name) -Force
}

Write-Host "[CodexAgy] Done! Artifacts ready in $outDir"
Get-ChildItem $outDir | Select-Object FullName, Length
