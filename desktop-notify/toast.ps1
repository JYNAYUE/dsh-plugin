<#
  Show one native Windows toast for the DeepSeek Harness desktop-notify plugin.

  This file must stay ASCII-only: Windows PowerShell 5.1 reads BOM-less
  scripts in the active ANSI code page, so all localized text is passed in
  through -Title/-Body (Node passes UTF-16 process arguments).

  The toast is attributed to the already-installed DeepSeek Harness
  AppUserModelID (registered by its Start Menu shortcut), so no shortcut or
  package registration is created here. If that id is not registered, the
  script falls back to the Windows PowerShell AppUserModelID.

  Exit code 0 means Windows accepted the toast; any failure writes one
  TOAST_FAILED line to stderr and exits 1.
#>
param(
  [Parameter(Mandatory = $true)][string]$Title,
  [Parameter(Mandatory = $true)][string]$Body,
  [string]$AppId = 'electron.app.DeepSeek Harness',
  [switch]$Silent
)

$ErrorActionPreference = 'Stop'

function ConvertTo-XmlText([string]$text) {
  if ($null -eq $text) { return '' }
  return [System.Security.SecurityElement]::Escape($text)
}

try {
  [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
  [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null

  $safeTitle = ConvertTo-XmlText $Title
  $safeBody = ConvertTo-XmlText $Body
  $audio = ''
  if ($Silent) { $audio = '<audio silent="true"/>' }

  $xml = @"
<toast>
  <visual>
    <binding template="ToastGeneric">
      <text>$safeTitle</text>
      <text>$safeBody</text>
    </binding>
  </visual>$audio
</toast>
"@

  $document = New-Object Windows.Data.Xml.Dom.XmlDocument
  $document.LoadXml($xml)
  $toast = New-Object Windows.UI.Notifications.ToastNotification $document

  $windowsPowerShellAppId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
  $candidates = @($AppId, 'electron.app.DeepSeek Harness', $windowsPowerShellAppId)
  $notifier = $null
  $lastError = $null
  foreach ($candidate in $candidates) {
    if ([string]::IsNullOrWhiteSpace($candidate)) { continue }
    try {
      $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($candidate)
      break
    } catch {
      $lastError = $_
    }
  }
  if ($null -eq $notifier) {
    if ($null -eq $lastError) { throw 'no AppUserModelID candidate was available' }
    throw $lastError
  }

  $notifier.Show($toast)
  exit 0
} catch {
  [Console]::Error.WriteLine('TOAST_FAILED: ' + $_.Exception.GetType().FullName + ': ' + $_.Exception.Message)
  exit 1
}
