# Stage 2 of the @local/dsh-restart bundle: stop this installation and start it
# again.
#
# This script must be started by the launcher (restart.ps1) through WMI, because
# the launcher itself lives inside the app's Electron job: killing the app closes
# that job and takes the launcher with it. A process created by Win32_Process.Create
# belongs to WmiPrvSE, not to this job, so it survives the app's death.
#
# It waits for -DelayMs (so the browser gets the HTTP response), stops every
# process of this installation, waits until they are gone, starts the executable
# again and verifies it came back. Every step is appended to -LogPath.

[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string] $AppPath,
  [string] $InstallDir = '',
  [string] $LogPath = '',
  [int] $DelayMs = 1200,
  [string] $EnvFile = '',
  [switch] $DryRun
)

$ErrorActionPreference = 'Continue'
$sep = [System.IO.Path]::DirectorySeparatorChar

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

# Every process that belongs to this installation: the executable itself and
# anything else living under the installation directory (the Electron helper
# processes and the Electron Node-mode Host child). This script lives in the
# Windows directory, so it is never part of this set.
function Get-AppProcesses {
  $result = @()
  foreach ($process in (Get-Process -ErrorAction SilentlyContinue)) {
    if ($process.Id -eq $PID) { continue }
    $path = $null
    try {
      $path = $process.Path
    } catch {
      continue
    }
    if ([string]::IsNullOrEmpty($path)) { continue }
    if ($path.Equals($AppPath, [System.StringComparison]::OrdinalIgnoreCase)) {
      $result += $process
      continue
    }
    if (-not [string]::IsNullOrEmpty($InstallDir) -and
        $path.StartsWith($InstallDir + $sep, [System.StringComparison]::OrdinalIgnoreCase)) {
      $result += $process
    }
  }
  return $result
}

function Stop-AppProcesses {
  param([object[]] $Targets)
  if ($Targets.Count -eq 0) { return }
  $described = ($Targets | ForEach-Object { '{0}:{1}' -f $_.Id, $_.ProcessName }) -join ', '
  Write-Log ('stopping {0} process(es): {1}' -f $Targets.Count, $described)
  foreach ($target in $Targets) {
    try {
      Stop-Process -Id $target.Id -Force -ErrorAction Stop
    } catch {
      Write-Log ('could not stop process {0}: {1}' -f $target.Id, $_.Exception.Message)
    }
  }
}

# WMI created this process, so its environment is the WMI provider's. The
# launcher handed the app's environment over; apply it to this process (and so
# to the app started below), then remove the handoff file immediately.
function Apply-HandedEnvironment {
  param([string] $File)
  if ([string]::IsNullOrEmpty($File) -or -not (Test-Path -LiteralPath $File)) { return $false }
  try {
    $pairs = Get-Content -LiteralPath $File -Raw -ErrorAction Stop | ConvertFrom-Json
    foreach ($property in $pairs.PSObject.Properties) {
      try {
        [System.Environment]::SetEnvironmentVariable($property.Name, [string]$property.Value, 'Process')
      } catch {
        # One unsupported variable name must not stop the restart.
      }
    }
    # Never start the Desktop executable in Electron's Node mode.
    [System.Environment]::SetEnvironmentVariable('ELECTRON_RUN_AS_NODE', $null, 'Process')
    return $true
  } catch {
    Write-Log ('could not apply the environment handoff: {0}' -f $_.Exception.Message)
    return $false
  } finally {
    Remove-Item -LiteralPath $File -Force -ErrorAction SilentlyContinue
  }
}

# A process that starts the app must not own a console window: the app would
# inherit it, the console would stay alive as long as the app runs, and the user
# would see a terminal that cannot be closed. Detaching right before the start
# makes the launch behave like an Explorer double-click.
function Detach-ConsoleWindow {
  try {
    if (-not ('DshRestart.ConsoleHost' -as [type])) {
      Add-Type -Namespace DshRestart -Name ConsoleHost -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)]
public static extern bool FreeConsole();
'@ -ErrorAction Stop
    }
    return [DshRestart.ConsoleHost]::FreeConsole()
  } catch {
    Write-Log ('could not detach the console window: {0}' -f $_.Exception.Message)
    return $false
  }
}

if (-not (Test-Path -LiteralPath $AppPath -PathType Leaf)) {
  Write-Log ('stage 2 aborting: executable not found at {0}' -f $AppPath)
  exit 2
}
if ([string]::IsNullOrEmpty($InstallDir)) {
  $InstallDir = Split-Path -LiteralPath $AppPath -Parent
}

$session = 'unknown'
$parent = 'unknown'
try {
  $self = Get-CimInstance Win32_Process -Filter ('ProcessId={0}' -f $PID) -ErrorAction Stop
  if ($null -ne $self) {
    $session = [string]$self.SessionId
    $parentInfo = Get-CimInstance Win32_Process -Filter ('ProcessId={0}' -f $self.ParentProcessId) -ErrorAction SilentlyContinue
    if ($null -ne $parentInfo) { $parent = $parentInfo.Name }
  }
} catch {
  # Diagnostics only.
}
Write-Log ('stage 2: pid={0} parent={1} session={2} app={3} install={4} delay={5}ms dryRun={6}' -f `
  $PID, $parent, $session, $AppPath, $InstallDir, $DelayMs, $DryRun.IsPresent)

$targets = @(Get-AppProcesses)
if ($DryRun.IsPresent) {
  $described = ($targets | ForEach-Object { '{0}:{1}:{2}' -f $_.Id, $_.ProcessName, $_.Path }) -join ' | '
  Write-Log ('dry run: would stop {0} process(es): {1}' -f $targets.Count, $described)
  exit 0
}

if ($DelayMs -gt 0) {
  Start-Sleep -Milliseconds $DelayMs
}

Stop-AppProcesses $targets

$deadline = (Get-Date).AddSeconds(15)
$remaining = @(Get-AppProcesses)
while ($remaining.Count -gt 0 -and (Get-Date) -lt $deadline) {
  Start-Sleep -Milliseconds 400
  $remaining = @(Get-AppProcesses)
}
if ($remaining.Count -gt 0) {
  Stop-AppProcesses $remaining
  Start-Sleep -Milliseconds 800
}

# Give Windows a moment to release the single-instance lock and the listening
# port before the executable starts again.
Start-Sleep -Milliseconds 400

# Apply the app's environment (PATH, DSH_* and so on) before starting it.
$envApplied = Apply-HandedEnvironment $EnvFile
if ($envApplied) { Write-Log 'applied the handed environment to the new app' }

# Give up this console window before the app is created: the app must not
# inherit it (see Detach-ConsoleWindow).
$consoleDetached = Detach-ConsoleWindow
if ($consoleDetached) { Write-Log 'detached the console window before starting the app' }

$started = $false
for ($attempt = 1; $attempt -le 2 -and -not $started; $attempt += 1) {
  try {
    Start-Process -FilePath $AppPath -WorkingDirectory $InstallDir -ErrorAction Stop
    Write-Log ('started the executable (attempt {0})' -f $attempt)
  } catch {
    Write-Log ('could not start the executable (attempt {0}): {1}' -f $attempt, $_.Exception.Message)
    Start-Sleep -Milliseconds 800
    continue
  }
  $verifyUntil = (Get-Date).AddSeconds(12)
  while ((Get-Date) -lt $verifyUntil) {
    Start-Sleep -Milliseconds 500
    if (@(Get-AppProcesses).Count -gt 0) {
      $started = $true
      break
    }
  }
}

if ($started) {
  Write-Log 'restart completed'
  exit 0
}
Write-Log 'restart could not be verified; the app may need to be started by hand'
exit 1
