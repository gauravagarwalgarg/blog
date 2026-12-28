<#
.SYNOPSIS
    Backwards-compatible PowerShell wrapper around `.agents/skills/blog-validation-harness/scripts/validate_blog.py`.
#>

param(
    [string]$BlogDir = "src/content/blog",
    [string]$TargetFile = "",
    [switch]$Strict,
    [switch]$Json
)

$RepoRoot = Split-Path -Parent $PSScriptRoot
$HarnessPy = Join-Path $RepoRoot ".agents\skills\blog-validation-harness\scripts\validate_blog.py"

$TargetArg = if ($TargetFile) { $TargetFile } else { $BlogDir }
$ExtraFlags = @()
if ($Strict) { $ExtraFlags += "--strict" }
if ($Json) { $ExtraFlags += "--json" }

if (Get-Command python3 -ErrorAction SilentlyContinue) {
    & python3 $HarnessPy $TargetArg @ExtraFlags
    exit $LASTEXITCODE
} elseif (Get-Command python -ErrorAction SilentlyContinue) {
    & python $HarnessPy $TargetArg @ExtraFlags
    exit $LASTEXITCODE
} elseif (Get-Command wsl -ErrorAction SilentlyContinue) {
    $RelTarget = $TargetArg -replace "\\", "/"
    & wsl -d Ubuntu-26.04 -- python3 ".agents/skills/blog-validation-harness/scripts/validate_blog.py" $RelTarget @ExtraFlags
    exit $LASTEXITCODE
} else {
    Write-Error "No Python interpreter found locally or in WSL Ubuntu-26.04."
    exit 1
}
