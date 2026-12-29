#Requires -Version 5.1
<#
.SYNOPSIS
    Builds the Page Reload extension into installable packages for Chrome/Edge and Firefox.

.DESCRIPTION
    Reads the version from manifest.json, assembles extension files into a
    clean dist\ directory, and produces versioned packages for Chrome/Edge (.zip)
    and Firefox (.xpi).

    The Chrome/Edge zip uses manifest.json as-is.
    The Firefox xpi patches the manifest: removes minimum_chrome_version and
    injects browser_specific_settings.gecko (required for Firefox to load the
    extension without AMO signing in development).

.PARAMETER OutputDir
    Directory where zips are written. Defaults to .\dist

.PARAMETER Clean
    Remove and recreate OutputDir before building.

.PARAMETER Target
    Which browser package(s) to build: Chrome, Firefox, or Both. Defaults to Both.

.EXAMPLE
    .\build.ps1
    .\build.ps1 -Clean
    .\build.ps1 -Target Firefox -Clean
    .\build.ps1 -OutputDir C:\releases -Clean
#>
[CmdletBinding()]
param (
    [string] $OutputDir = '.\dist',
    [switch] $Clean,
    [ValidateSet('Chrome', 'Firefox', 'Both')]
    [string] $Target = 'Both'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# ── Resolve paths ──────────────────────────────────────────────────────────
$ScriptDir    = $PSScriptRoot
$ManifestPath = Join-Path $ScriptDir 'manifest.json'

# ── Read version from manifest.json ────────────────────────────────────────
if (-not (Test-Path $ManifestPath)) {
    Write-Error "manifest.json not found at: $ManifestPath"
    exit 1
}

$manifest = Get-Content $ManifestPath -Raw | ConvertFrom-Json
$version  = $manifest.version
if ([string]::IsNullOrWhiteSpace($version)) {
    Write-Error 'Could not read version from manifest.json'
    exit 1
}

Write-Host "Building Page Reload v$version  [Target: $Target]" -ForegroundColor Cyan

# ── Files to include in the package ────────────────────────────────────────
$includeFiles = @(
    'manifest.json',
    'background.js',
    'shared.js',
    'popup.html',
    'popup.css',
    'popup.js',
    'theme-init.js',
    'icons/icon-16.png',
    'icons/icon-32.png',
    'icons/icon-48.png',
    'icons/icon-128.png'
)

# ── Validate all source files exist ────────────────────────────────────────
$missing = $includeFiles | Where-Object { -not (Test-Path (Join-Path $ScriptDir $_)) }
if ($missing) {
    Write-Error "Missing source file(s):`n  $($missing -join "`n  ")"
    exit 1
}

# ── Prepare output directory ───────────────────────────────────────────────
$OutputDir = [System.IO.Path]::GetFullPath((Join-Path $ScriptDir $OutputDir))
if ($Clean -and (Test-Path $OutputDir)) {
    Write-Host "Cleaning $OutputDir" -ForegroundColor Yellow
    Remove-Item $OutputDir -Recurse -Force
}
New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

# ── Helper: build one zip from a staging dir ──────────────────────────────
function Build-Zip {
    param(
        [string] $Label,
        [string] $ZipPath,
        [scriptblock] $StageFiles
    )

    Write-Host ""
    Write-Host "$Label" -ForegroundColor Cyan

    $stagingDir = Join-Path $OutputDir "staging-$Label"
    New-Item -ItemType Directory -Path $stagingDir -Force | Out-Null

    & $StageFiles $stagingDir

    if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }

    $archive = [System.IO.Compression.ZipFile]::Open($ZipPath, [System.IO.Compression.ZipArchiveMode]::Create)
    try {
        Get-ChildItem -Path $stagingDir -Recurse -File | ForEach-Object {
            $relativePath = $_.FullName.Substring($stagingDir.Length).TrimStart('\', '/')
            $entryName = $relativePath.Replace('\', '/')
            $null = [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $archive,
                $_.FullName,
                $entryName,
                [System.IO.Compression.CompressionLevel]::Optimal
            )
        }
    }
    finally {
        $archive.Dispose()
    }

    Remove-Item $stagingDir -Recurse -Force

    $size = (Get-Item $ZipPath).Length
    Write-Host "  -> $ZipPath  ($([math]::Round($size / 1KB, 1)) KB)" -ForegroundColor Green
}

# ── Helper: copy standard source files into staging ───────────────────────
function Copy-SourceFiles {
    param([string] $StagingDir, [string[]] $Files)
    foreach ($file in $Files) {
        $src  = Join-Path $ScriptDir $file
        $dest = Join-Path $StagingDir $file
        $destFolder = Split-Path $dest -Parent
        if (-not (Test-Path $destFolder)) {
            New-Item -ItemType Directory -Path $destFolder -Force | Out-Null
        }
        Copy-Item -Path $src -Destination $dest -Force
        Write-Host "  + $file" -ForegroundColor DarkGray
    }
}

# ── Chrome build ───────────────────────────────────────────────────────────
if ($Target -in 'Chrome', 'Both') {
    $chromeZip = Join-Path $OutputDir "page-reload-v$version-chrome.zip"
    Build-Zip -Label 'Chrome' -ZipPath $chromeZip -StageFiles {
        param($dir)
        Copy-SourceFiles -StagingDir $dir -Files $includeFiles
    }
}

# ── Firefox build ──────────────────────────────────────────────────────────
if ($Target -in 'Firefox', 'Both') {
    $ffZip = Join-Path $OutputDir "page-reload-v$version-firefox.xpi"
    Build-Zip -Label 'Firefox' -ZipPath $ffZip -StageFiles {
        param($dir)

        # Copy all non-manifest files unchanged
        $nonManifest = $includeFiles | Where-Object { $_ -ne 'manifest.json' }
        Copy-SourceFiles -StagingDir $dir -Files $nonManifest

        # Patch manifest for Firefox:
        #   - Remove minimum_chrome_version (Chrome-only field)
        #   - Add browser_specific_settings.gecko with extension id
        $ffManifest = Get-Content $ManifestPath -Raw | ConvertFrom-Json
        $ffManifest.PSObject.Properties.Remove('minimum_chrome_version')

        # Firefox uses background.scripts instead of background.service_worker
        $ffManifest.background = [PSCustomObject]@{
            scripts = @('background.js')
            type    = 'module'
        }

        $geckoSettings = [PSCustomObject]@{
            gecko = [PSCustomObject]@{
                id                 = 'page-reload@local'
                strict_min_version = '142.0'
                data_collection_permissions = [PSCustomObject]@{
                    required = @('none')
                    optional = @()
                }
            }
        }
        Add-Member -InputObject $ffManifest -MemberType NoteProperty `
            -Name 'browser_specific_settings' -Value $geckoSettings

        $ffManifestJson = $ffManifest | ConvertTo-Json -Depth 10
        $ffManifestPath = Join-Path $dir 'manifest.json'
        Set-Content -Path $ffManifestPath -Value $ffManifestJson -Encoding UTF8
        Write-Host "  + manifest.json  (patched for Firefox)" -ForegroundColor DarkGray
    }
}

# ── Summary ────────────────────────────────────────────────────────────────
Write-Host ""
Write-Host "Done." -ForegroundColor Green
Write-Host ""
if ($Target -in 'Chrome', 'Both') {
    Write-Host "Chrome/Edge install:" -ForegroundColor Cyan
    Write-Host "  1. Open chrome://extensions or edge://extensions"
    Write-Host "  2. Enable Developer mode"
    Write-Host "  3. Drag-and-drop the -chrome.zip onto the page"
    Write-Host ""
}
if ($Target -in 'Firefox', 'Both') {
    Write-Host "Firefox install:" -ForegroundColor Cyan
    Write-Host "  1. Open about:debugging#/runtime/this-firefox"
    Write-Host "  2. Click 'Load Temporary Add-on'"
    Write-Host "  3. Select the .xpi file"
    Write-Host "  (Temporary installs are removed on Firefox restart."
    Write-Host "   For permanent install, submit to addons.mozilla.org.)"
}
