param(
    [string] $Python = $env:PYTHON
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
Set-Location $Root

if (-not $Python) {
    if (Get-Command python -ErrorAction SilentlyContinue) { $Python = 'python' }
    elseif (Get-Command python3 -ErrorAction SilentlyContinue) { $Python = 'python3' }
    else { throw 'Python 3 is required for the bridge checks. Set PYTHON or pass -Python.' }
}
if (-not (Get-Command $Python -ErrorAction SilentlyContinue)) {
    throw "Python executable '$Python' was not found. Set PYTHON or pass -Python."
}

$Npm = if ([System.Runtime.InteropServices.RuntimeInformation]::IsOSPlatform(
    [System.Runtime.InteropServices.OSPlatform]::Windows)) { 'npm.cmd' } else { 'npm' }
function Invoke-Step([string] $Name, [string] $Executable, [string[]] $Arguments) {
    Write-Host "`n==> $Name"
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Name failed with exit code $LASTEXITCODE" }
}

Invoke-Step 'Romeo compiler version' 'node' @('src/cli.js', 'version', '--json')
Invoke-Step 'Compiler and runtime tests' $Npm @('test')

Write-Host "`n==> Python bridge tests"
$PreviousPythonPath = $env:PYTHONPATH
try {
    $env:PYTHONPATH = Join-Path $Root 'integrations/python'
    Invoke-Step 'Python bridge tests' $Python @('-m', 'unittest', 'discover', '-s', 'integrations/python')
} finally {
    $env:PYTHONPATH = $PreviousPythonPath
}

Invoke-Step 'Numeric benchmark smoke check' $Npm @('run', 'bench')
Invoke-Step 'Constant-folding benchmark check' $Npm @('run', 'bench:fold')
Invoke-Step 'Game-loop benchmark check' $Npm @('run', 'bench:app')
Write-Host "`nRomeo local verification completed."
