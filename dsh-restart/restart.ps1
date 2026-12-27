# Launcher for the @local/dsh-restart bundle.
#
# The Host plugin spawns this script as a hidden child process and answers the
# browser request immediately. This script only has to do one thing: create the
# stage-2 worker (`restart-stage2.ps1`) in a process that is NOT part of the
# app's Electron job — because the launcher itself dies together with the app.
#
# Win32_Process.Create runs the new process under WmiPrvSE, outside the caller's
# job, so stage 2 survives the app's death, stops the app, and starts it again.
# If WMI process creation is unavailable, the launcher aborts without stopping
# anything: closing the app without being able to reopen it is worse than not
# restarting at all.

[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string] $AppPath,
  [string] $InstallDir = '',
  [string] $LogPath = '',
  [int] $DelayMs = 1200,
  [int] $HostPid = 0,
  [switch] $DryRun
)
$ErrorActionPreference = 'Continue'

function Write-Log {
  param([string] $Message)
  $line = '[{0:yyyy-MM-dd HH:mm:ss.fff}] {1}' -f (Get-Date), $Message
  if (-not [string]::IsNullOrEmpty($LogPath)) {
    try {
      Add-Content -LiteralPath $LogPath -Value $line -Encoding UTF8 -ErrorAction Stop
    } catch {
      # A read-only plugin directory must not break the restart.
    }
  }
}

function Quote-Argument {
  param([string] $Value)
  return '"' + $Value.Replace('"', '""') + '"'
}

if (-not (Test-Path -LiteralPath $AppPath -PathType Leaf)) {
  Write-Log ('launcher aborting: executable not found at {0}' -f $AppPath)
  exit 2
}
if ([string]::IsNullOrEmpty($InstallDir)) {
  $InstallDir = Split-Path -LiteralPath $AppPath -Parent
}

$stage2 = Join-Path $PSScriptRoot 'restart-stage2.ps1'
if (-not (Test-Path -LiteralPath $stage2 -PathType Leaf)) {
  Write-Log ('launcher aborting: stage 2 not found at {0}' -f $stage2)
  exit 3
}

Write-Log ('launcher: pid={0} host={1} app={2} install={3} delay={4}ms dryRun={5}' -f `
  $PID, $HostPid, $AppPath, $InstallDir, $DelayMs, $DryRun.IsPresent)

if ($DryRun.IsPresent) {
  Write-Log 'dry run: would create the stage-2 worker through WMI and exit'
  exit 0
}

$powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
if (-not (Test-Path -LiteralPath $powershell)) { $powershell = 'powershell.exe' }

# WMI creates stage 2 with the WMI provider's environment, not this process's.
# Hand the launcher's environment over in a short-lived file so the restarted
# app keeps the same PATH and DSH_* variables it had before.
$envFile = ''
$envArguments = @()
try {
  $envFile = Join-Path ([System.IO.Path]::GetTempPath()) ('dsh-restart-env-' + [guid]::NewGuid().ToString('N') + '.json')
  $pairs = @{}
  foreach ($entry in (Get-ChildItem Env:)) {
    if ([string]::IsNullOrEmpty($entry.Name)) { continue }
    # The Host runs as Electron's Node child and carries this flag; handing it
    # to the restarted executable would start it as Node instead of the GUI.
    if ($entry.Name -eq 'ELECTRON_RUN_AS_NODE') { continue }
    $pairs[$entry.Name] = [string]$entry.Value
  }
  ($pairs | ConvertTo-Json -Compress) | Set-Content -LiteralPath $envFile -Encoding UTF8 -ErrorAction Stop
  $envArguments = @('-EnvFile', (Quote-Argument $envFile))
} catch {
  $envFile = ''
  $envArguments = @()
  Write-Log ('could not prepare the environment handoff: {0}' -f $_.Exception.Message)
}

$stage2Arguments = @(
  '-NoProfile',
  '-NonInteractive',
  '-ExecutionPolicy',
  'Bypass',
  '-WindowStyle',
  'Hidden',
  '-File',
  (Quote-Argument $stage2),
  '-AppPath',
  (Quote-Argument $AppPath),
  '-InstallDir',
  (Quote-Argument $InstallDir),
  '-LogPath',
  (Quote-Argument $LogPath),
  '-DelayMs',
  [string]$DelayMs
) + $envArguments
$commandLine = (Quote-Argument $powershell) + ' ' + ($stage2Arguments -join ' ')

$startup = $null
try {
  # STARTUPINFO.wShowWindow = SW_HIDE: WMI creates the console window hidden
  # from the first frame, so the restarted app never attaches to a visible one.
  $startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 } -ErrorAction Stop
} catch {
  $startup = $null
  Write-Log ('could not build the hidden startup information: {0}' -f $_.Exception.Message)
}

$created = $false
try {
  # Try with the hidden startup information first; if the provider refuses the
  # instance, retry without it. A visible console is not a reason to refuse the
  # restart: stage 2 detaches that console before starting the app.
  $attempts = @()
  if ($null -ne $startup) { $attempts += @{ Startup = $startup } }
  $attempts += @{ Startup = $null }

  foreach ($attempt in $attempts) {
    $arguments = @{
      CommandLine = $commandLine
      CurrentDirectory = $InstallDir
    }
    if ($null -ne $attempt.Startup) { $arguments['ProcessStartupInformation'] = $attempt.Startup }
    try {
      $result = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments $arguments -ErrorAction Stop
    } catch {
      Write-Log ('WMI create attempt failed: {0}' -f $_.Exception.Message)
      continue
    }
    if ($null -ne $result -and $result.ReturnValue -eq 0) {
      $created = $true
      Write-Log ('stage 2 created through WMI: pid={0}' -f $result.ProcessId)
      break
    }
    Write-Log ('WMI create returned {0}' -f $result.ReturnValue)
  }

  if ($created) { exit 0 }
  Write-Log 'WMI process creation failed; nothing was stopped'
  exit 4
} finally {
  # Stage 2 reads and removes the handoff itself; only a failed creation leaves
  # the file for this branch.
  if (-not $created -and -not [string]::IsNullOrEmpty($envFile) -and (Test-Path -LiteralPath $envFile)) {
    Remove-Item -LiteralPath $envFile -Force -ErrorAction SilentlyContinue
  }
}
