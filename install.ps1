# UNTESTED: written for Windows 11, but never run there. See WINDOWS-TEST.md.
# Sets up the sandbox. Shows what it will change and asks first.
param([switch]$Check, [switch]$Yes)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

function Stop-Setup([string]$Message, [string[]]$Next = @()) {
    Write-Host "Error: $Message"
    foreach ($line in $Next) { Write-Host "  $line" }
    exit 3
}
function Test-Command([string]$Name) { [bool](Get-Command $Name -ErrorAction SilentlyContinue) }

if ([Environment]::OSVersion.Version.Build -lt 22000) { Stop-Setup 'This needs Windows 11.' }
if ($env:PROCESSOR_ARCHITECTURE -ne 'AMD64') { Stop-Setup 'This needs an x64 PC.' }

# What only a person can do. It is collected first, so that one run shows everything that is missing.
$first = @()
# Reading this needs no administrator. Turning it on does.
$hypervisor = Get-CimInstance -ClassName Win32_OptionalFeature -Filter "Name='HypervisorPlatform'"
if ($hypervisor.InstallState -ne 1) {
    $first += @{ What = 'Windows Hypervisor Platform is off.'; Next = @(
        'An administrator can turn it on in PowerShell, followed by a restart:',
        'Enable-WindowsOptionalFeature -Online -FeatureName HypervisorPlatform -All') }
}
if (-not (Test-Command ssh.exe)) { $first += @{ What = 'The OpenSSH client is missing.'; Next = @('Add it in Settings > System > Optional features > OpenSSH Client.') } }

$packages = [ordered]@{ git = 'Git.Git'; node = 'OpenJS.NodeJS.LTS'; sbx = 'Docker.sbx' }
$missing = @($packages.Keys | Where-Object { -not (Test-Command $_) })
foreach ($one in $first) {
    Write-Host "Do this yourself first: $($one.What)"
    foreach ($line in $one.Next) { Write-Host "  $line" }
}
if ($missing.Count) {
    Write-Host "Will be installed with winget: $($missing -join ', ')"
    Write-Host 'After that, these change on this computer, if they are not like this yet:'
    Write-Host '  - All websites are blocked for sandboxes by default'
    Write-Host "  - Sandboxes can't use your SSH keys, browser or copied text (Docker Sandboxes restarts)"
    Write-Host '  - /sandbox in Claude, sandbox in the terminal (added to your Path), and an entry in Windows Terminal'
}
if ($first.Count) { Write-Host 'Nothing was changed. After that first step, run this again.'; exit 3 }
if ($missing.Count) {
    if ($Check) { Write-Host 'Nothing was changed. To set it up, run this again without -Check.'; exit 3 }
    if (-not $Yes -and (Read-Host 'Install these? Type yes or no') -notmatch '^(y|yes)$') { Write-Host 'Cancelled. Nothing was changed.'; exit 130 }
    foreach ($name in $missing) {
        winget install --exact --id $packages[$name]
        if ($LASTEXITCODE -ne 0) { Stop-Setup "$name could not be installed." }
    }
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}

$options = @()
if ($Check) { $options += '--check' }
if ($Yes) { $options += '--yes' }
node bin/sandbox.mjs setup @options
$result = $LASTEXITCODE

# A Windows Terminal entry, added as a separate file so your own settings are not touched.
if ($result -eq 0 -and -not $Check) {
    $folder = Join-Path $env:LOCALAPPDATA 'Microsoft\Windows Terminal\Fragments\Sandbox'
    New-Item -ItemType Directory -Force -Path $folder | Out-Null
    $command = Join-Path $env:USERPROFILE '.sandbox\bin\sandbox.cmd'
    $entry = @{ profiles = @(@{ name = 'Claude in a sandbox'; commandline = "cmd.exe /k `"$command`""; startingDirectory = '%USERPROFILE%' }) }
    [IO.File]::WriteAllText((Join-Path $folder 'sandbox.json'), ($entry | ConvertTo-Json -Depth 5))
    Write-Host 'Added "Claude in a sandbox" to Windows Terminal.'
}
exit $result
