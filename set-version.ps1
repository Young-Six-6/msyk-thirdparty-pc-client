#requires -Version 7.0

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidatePattern('^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$')]
    [string]$Version
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)

function Read-Utf8File {
    param([Parameter(Mandatory = $true)][string]$Path)
    return [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
}

function Add-PendingFile {
    param(
        [Parameter(Mandatory = $true)][System.Collections.Generic.Dictionary[string, string]]$Pending,
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Content
    )
    $Pending[$Path] = $Content
}

$packagePath = Join-Path $root 'package.json'
$lockPath = Join-Path $root 'package-lock.json'
$packageText = Read-Utf8File $packagePath
$lockText = Read-Utf8File $lockPath
$packageJson = $packageText | ConvertFrom-Json
$lockJson = $lockText | ConvertFrom-Json -AsHashtable
$oldVersion = [string]$packageJson.version
$lockRootVersion = [string]$lockJson.version
$lockPackageVersion = [string]$lockJson.packages[''].version

if ($oldVersion -notmatch '^\d+\.\d+\.\d+$') {
    throw "Current package version is invalid: $oldVersion"
}
if ($oldVersion -ne $lockRootVersion -or $oldVersion -ne $lockPackageVersion) {
    Write-Warning "Repairing version mismatch: package=$oldVersion lock=$lockRootVersion lockRoot=$lockPackageVersion"
}

$parts = $Version.Split('.') | ForEach-Object { [int64]$_ }
$versionCode = $parts[0] * 10000 + $parts[1] * 100 + $parts[2]
if ($parts[1] -gt 99 -or $parts[2] -gt 99) {
    throw 'Minor and patch versions must be between 0 and 99 because Android versionCode uses major*10000+minor*100+patch.'
}
if ($versionCode -gt 2100000000) {
    throw "Android versionCode is too large: $versionCode"
}

$pending = [System.Collections.Generic.Dictionary[string, string]]::new(
    [System.StringComparer]::OrdinalIgnoreCase
)

$packageVersionPattern = '(?m)^(\s*"version"\s*:\s*")[^"]+(")'
$newPackageText = [regex]::Replace(
    $packageText,
    $packageVersionPattern,
    { param($match) $match.Groups[1].Value + $Version + $match.Groups[2].Value },
    1
)
Add-PendingFile $pending $packagePath $newPackageText

$lockVersionMatches = [regex]::Matches($lockText, $packageVersionPattern)
if ($lockVersionMatches.Count -lt 2) {
    throw 'package-lock.json does not contain the expected root version fields.'
}
$newLockText = $lockText
for ($index = 1; $index -ge 0; $index--) {
    $match = $lockVersionMatches[$index]
    $replacement = $match.Groups[1].Value + $Version + $match.Groups[2].Value
    $newLockText = $newLockText.Remove($match.Index, $match.Length).Insert($match.Index, $replacement)
}
Add-PendingFile $pending $lockPath $newLockText

$rendererRoot = Join-Path $root 'renderer'
$rendererFiles = Get-ChildItem -LiteralPath $rendererRoot -Recurse -File |
    Where-Object { $_.Extension -in '.html', '.js', '.css', '.json' }
$rendererVersionPattern = '(?<prefix>[?&]v=|(?<![\w])v)(?<version>\d+\.\d+\.\d+)'
foreach ($file in $rendererFiles) {
    $content = Read-Utf8File $file.FullName
    if ($content -notmatch $rendererVersionPattern) {
        continue
    }
    $updated = [regex]::Replace(
        $content,
        $rendererVersionPattern,
        { param($match) $match.Groups['prefix'].Value + $Version }
    )
    Add-PendingFile $pending $file.FullName $updated
}

$checkPackage = $pending[$packagePath] | ConvertFrom-Json
$checkLock = $pending[$lockPath] | ConvertFrom-Json -AsHashtable
if (([string]$checkPackage.version -ne $Version) -or
    ([string]$checkLock.version -ne $Version) -or
    ([string]$checkLock.packages[''].version -ne $Version)) {
    throw 'Generated package metadata failed version validation. No files were written.'
}

$changedFiles = [System.Collections.Generic.List[string]]::new()
foreach ($entry in $pending.GetEnumerator()) {
    $before = Read-Utf8File $entry.Key
    if ($before -ceq $entry.Value) {
        continue
    }
    [System.IO.File]::WriteAllText($entry.Key, $entry.Value, $utf8NoBom)
    $changedFiles.Add([System.IO.Path]::GetRelativePath($root, $entry.Key))
}

$rendererMismatches = [System.Collections.Generic.List[string]]::new()
foreach ($file in $rendererFiles) {
    $content = Read-Utf8File $file.FullName
    foreach ($match in [regex]::Matches($content, $rendererVersionPattern)) {
        if ($match.Groups['version'].Value -ne $Version) {
            $rendererMismatches.Add(
                "$([System.IO.Path]::GetRelativePath($root, $file.FullName)): $($match.Value)"
            )
        }
    }
}
if ($rendererMismatches.Count -gt 0) {
    throw "App version references remain inconsistent:`n$($rendererMismatches -join [Environment]::NewLine)"
}

if ($changedFiles.Count -eq 0) {
    Write-Host "Version is already $Version. No files changed."
    exit 0
}

Write-Host "Version updated: $oldVersion -> $Version"
Write-Host "Android versionCode: $versionCode"
Write-Host 'Changed files:'
$changedFiles | Sort-Object | ForEach-Object { Write-Host "  $_" }
Write-Host 'Android Gradle and GitHub Actions read package.json automatically.'
