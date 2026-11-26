param(
  [ValidateSet('start', 'status', 'stop')][string]$Action = 'start',
  [string]$EnvFile = (Join-Path $env:LOCALAPPDATA 'hstack-helpscout\watch.env'),
  [string]$CredentialsEnvFile = ''
)
$ErrorActionPreference = 'Stop'
$runDir = Join-Path $env:LOCALAPPDATA 'hstack-helpscout'
$pidFile = Join-Path $runDir 'watch-process.json'
$log = Join-Path $runDir 'watch.log'
$errorLog = Join-Path $runDir 'watch.err'
$runner = Join-Path $PSScriptRoot 'helpscout-intake.mjs'
New-Item -ItemType Directory -Path $runDir -Force | Out-Null

$mutex = [Threading.Mutex]::new($false, 'Local\HstackHelpScoutWatcher')
$locked = $false
try {
  try { $locked = $mutex.WaitOne(5000) } catch [Threading.AbandonedMutexException] { $locked = $true }
  if (-not $locked) { throw 'Another watcher control command is running.' }
  $watcher = $null
  if (Test-Path -LiteralPath $pidFile) {
    $receipt = Get-Content -LiteralPath $pidFile -Raw | ConvertFrom-Json
    $candidate = Get-Process -Id $receipt.Id -ErrorAction SilentlyContinue
    if ($candidate -and $candidate.ProcessName -eq 'node' -and
        $candidate.StartTime.ToUniversalTime().Ticks.ToString() -eq $receipt.Started) {
      $watcher = $candidate
    }
  }

  if ($Action -eq 'stop') {
    if ($watcher) {
      Stop-Process -InputObject $watcher
      if (-not $watcher.WaitForExit(5000)) { throw 'Watcher did not exit.' }
      Remove-Item -LiteralPath $pidFile
      Write-Output 'Watcher stopped.'
    } else { Write-Output 'Watcher is stopped.' }
    return
  }
  if ($Action -eq 'start' -and -not $watcher) {
    if (-not (Test-Path -LiteralPath $EnvFile -PathType Leaf)) {
      throw "Create watcher configuration once at $EnvFile. See the Help Scout intake guide."
    }
    $resolvedEnv = (Resolve-Path -LiteralPath $EnvFile).Path
    $env:HSTACK_HELPSCOUT_STATE_DIR = Join-Path $runDir 'state'
    $sinceFile = Join-Path $runDir 'since.txt'
    if (-not (Test-Path -LiteralPath $sinceFile)) {
      [DateTime]::UtcNow.ToString('o') | Set-Content -LiteralPath $sinceFile -Encoding ascii
    }
    $env:HSTACK_HELPSCOUT_SINCE = (Get-Content -LiteralPath $sinceFile -Raw).Trim()
    $launchArgs = '--env-file="{0}" "{1}" watch' -f $resolvedEnv, $runner
    if (-not $PSBoundParameters.ContainsKey('CredentialsEnvFile')) {
      $defaultCredentials = Join-Path $runDir 'cs-dashboard.env'
      if (Test-Path -LiteralPath $defaultCredentials -PathType Leaf) {
        $CredentialsEnvFile = $defaultCredentials
      }
    }
    if ($CredentialsEnvFile) {
      if (-not (Test-Path -LiteralPath $CredentialsEnvFile -PathType Leaf)) {
        throw "Credentials environment file not found: $CredentialsEnvFile"
      }
      $resolvedCredentials = (Resolve-Path -LiteralPath $CredentialsEnvFile).Path
      $launchArgs = ('--env-file="{0}" ' -f $resolvedCredentials) + $launchArgs
    }
    $watcher = Start-Process -FilePath (Get-Command node -CommandType Application | Select-Object -First 1).Source `
      -ArgumentList $launchArgs `
      -WindowStyle Hidden -PassThru -RedirectStandardOutput $log -RedirectStandardError $errorLog
    if ($watcher.WaitForExit(1000)) { throw "Watcher exited with code $($watcher.ExitCode). See $errorLog." }
    @{ Id = $watcher.Id; Started = $watcher.StartTime.ToUniversalTime().Ticks.ToString() } |
      ConvertTo-Json -Compress | Set-Content -LiteralPath $pidFile -Encoding ascii
  }
  if ($watcher) { Write-Output "Watcher running (PID $($watcher.Id)). Logs: $log and $errorLog" }
  else { Write-Output "Watcher is stopped. Logs: $log and $errorLog" }
} finally {
  if ($locked) { $mutex.ReleaseMutex() }
  $mutex.Dispose()
}
