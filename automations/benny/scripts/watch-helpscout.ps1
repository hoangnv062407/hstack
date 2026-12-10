param(
  [ValidateSet('start', 'status', 'stop', 'update', 'schedule')][string]$Action = 'start',
  [string]$EnvFile = (Join-Path $env:LOCALAPPDATA 'hstack-helpscout\watch.env'),
  [string]$CredentialsEnvFile = ''
)
$ErrorActionPreference = 'Stop'
$runDir = Join-Path $env:LOCALAPPDATA 'hstack-helpscout'
$pidFile = Join-Path $runDir 'watch-process.json'
$log = Join-Path $runDir 'watch.log'
$errorLog = Join-Path $runDir 'watch.err'
$updateLog = Join-Path $runDir 'watch-update.log'
$runner = Join-Path $PSScriptRoot 'helpscout-intake.mjs'
New-Item -ItemType Directory -Path $runDir -Force | Out-Null

function Write-Update($message) {
  if ($Action -eq 'update') {
    Add-Content -Encoding UTF8 -LiteralPath $updateLog -Value "[$([DateTime]::UtcNow.ToString('o'))] $message"
  }
  Write-Output $message
}

if ($Action -eq 'schedule') {
  $taskName = 'HStack Benny Watcher Update'
  $existingTask = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  if ($existingTask -and $existingTask.State -eq 'Running') {
    Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  }
  $job = New-ScheduledTaskAction -Execute (Join-Path $PSHOME 'powershell.exe') `
    -Argument ('-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File "{0}" update' -f $PSCommandPath)
  $principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) `
    -LogonType Interactive -RunLevel Limited
  $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  Register-ScheduledTask -TaskName $taskName -Action $job -Principal $principal -Settings $settings `
    -Description 'Apply the latest local HStack watcher build after accepted work finishes.' -Force | Out-Null
  Start-ScheduledTask -TaskName $taskName
  Write-Output "Watcher update is scheduled. See $updateLog."
  return
}

$manifest = Join-Path $PSScriptRoot '..\..\..\.claude-plugin\plugin.json'
function Find-RepoEnv($startDir) {
  $dir = $startDir
  for ($i = 0; $i -lt 6 -and $dir; $i++) {
    $candidate = Join-Path $dir '.env'
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
    $parent = Split-Path -Path $dir -Parent
    if ($parent -eq $dir) { break }
    $dir = $parent
  }
  return ''
}
$repoEnv = Find-RepoEnv $PSScriptRoot
$envFileExplicit = $PSBoundParameters.ContainsKey('EnvFile')
$credentialsExplicit = $PSBoundParameters.ContainsKey('CredentialsEnvFile')

function Get-WatcherBuild {
  if (Test-Path -LiteralPath $manifest -PathType Leaf) {
    (Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json).version
  } else { (Get-FileHash -LiteralPath $runner).Hash }
}

function Read-WatcherReceipt {
  if (Test-Path -LiteralPath $pidFile) { Get-Content -LiteralPath $pidFile -Raw | ConvertFrom-Json }
}

function Find-Watcher($receipt) {
  if (-not $receipt) { return }
  $process = Get-Process -Id $receipt.Id -ErrorAction SilentlyContinue
  if ($process -and $process.ProcessName -eq 'node' -and
      $process.StartTime.ToUniversalTime().Ticks.ToString() -eq $receipt.Started) {
    $process
  }
}

function Resolve-LaunchSettings($receipt) {
  $chosenEnv = if ($envFileExplicit) {
    $EnvFile
  } elseif ($repoEnv -and (Test-Path -LiteralPath $repoEnv -PathType Leaf)) {
    $repoEnv
  } elseif ($receipt -and $receipt.EnvFile -and (Test-Path -LiteralPath $receipt.EnvFile -PathType Leaf)) {
    $receipt.EnvFile
  } else {
    $EnvFile
  }
  if (-not (Test-Path -LiteralPath $chosenEnv -PathType Leaf)) {
    throw "Create .env from .env.example in the hstack repo (or create $chosenEnv). See the Help Scout intake guide."
  }
  $chosenCredentials = $CredentialsEnvFile
  if (-not $credentialsExplicit) {
    if ($repoEnv -and $chosenEnv -eq $repoEnv) {
      $chosenCredentials = ''
    } elseif ($receipt -and $receipt.PSObject.Properties['CredentialsEnvFile']) {
      $chosenCredentials = $receipt.CredentialsEnvFile
    } else {
      $defaultCredentials = Join-Path $runDir 'cs-dashboard.env'
      if (Test-Path -LiteralPath $defaultCredentials -PathType Leaf) { $chosenCredentials = $defaultCredentials }
    }
  }
  $resolvedCredentials = ''
  if ($chosenCredentials) {
    if (-not (Test-Path -LiteralPath $chosenCredentials -PathType Leaf)) {
      throw "Credentials environment file not found: $chosenCredentials"
    }
    $resolvedCredentials = (Resolve-Path -LiteralPath $chosenCredentials).Path
  }
  @{
    EnvFile = (Resolve-Path -LiteralPath $chosenEnv).Path
    CredentialsEnvFile = $resolvedCredentials
    Node = (Get-Command node -CommandType Application | Select-Object -First 1).Source
  }
}

function Start-Watcher($settings) {
  $build = Get-WatcherBuild
  $env:HSTACK_HELPSCOUT_STATE_DIR = Join-Path $runDir 'state'
  $sinceFile = Join-Path $runDir 'since.txt'
  if (-not (Test-Path -LiteralPath $sinceFile)) {
    [DateTime]::UtcNow.ToString('o') | Set-Content -LiteralPath $sinceFile -Encoding ascii
  }
  $env:HSTACK_HELPSCOUT_SINCE = (Get-Content -LiteralPath $sinceFile -Raw).Trim()
  $env:HSTACK_ENV_FILE = $settings.EnvFile
  $drainName = 'watch-drain-' + [Guid]::NewGuid().ToString('N')
  $env:HSTACK_HELPSCOUT_DRAIN_FILE = Join-Path $runDir $drainName
  $logsDir = Join-Path $runDir 'watch-logs'
  New-Item -ItemType Directory -Path $logsDir -Force | Out-Null
  $stamp = [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0, 8)
  $watchLog = Join-Path $logsDir "watch-$stamp.log"
  $watchErrLog = Join-Path $logsDir "watch-$stamp.err"
  $launchArgs = '--env-file="{0}" "{1}" watch' -f $settings.EnvFile, $runner
  if ($settings.CredentialsEnvFile) {
    $launchArgs = ('--env-file="{0}" ' -f $settings.CredentialsEnvFile) + $launchArgs
  }
  $process = Start-Process -FilePath $settings.Node -ArgumentList $launchArgs -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput $watchLog -RedirectStandardError $watchErrLog
  if ($process.WaitForExit(1000)) { throw "Watcher exited with code $($process.ExitCode). See $watchErrLog." }
  $receipt = @{
    Id = $process.Id
    Started = $process.StartTime.ToUniversalTime().Ticks.ToString()
    Build = $build
    Drain = $drainName
    EnvFile = $settings.EnvFile
    CredentialsEnvFile = $settings.CredentialsEnvFile
    Log = $watchLog
    ErrorLog = $watchErrLog
  }
  $receipt | ConvertTo-Json -Compress | Set-Content -LiteralPath $pidFile -Encoding UTF8
  Write-Update "Watcher running (PID $($process.Id), build $build). Logs: $watchLog and $watchErrLog"
}

function Test-LegacyIdle($process) {
  $state = Join-Path $runDir 'state'
  $cursor = Get-ChildItem -LiteralPath $state -Filter 'scan-*.json' -File -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
  if (-not $cursor -or $cursor.LastWriteTimeUtc -lt $process.StartTime.ToUniversalTime()) { return $false }
  $checkpoint = Get-Content -LiteralPath $cursor.FullName -Raw | ConvertFrom-Json
  $began = $process.StartTime.ToUniversalTime()
  foreach ($file in Get-ChildItem -LiteralPath $state -File) {
    if ($file.LastWriteTimeUtc -lt $began -or $file.Name -notmatch '^([1-9][0-9]*-[1-9][0-9]*)\.(intent|json)$') { continue }
    $key = $Matches[1]
    $claimPath = Join-Path $state ($key + '.json')
    if (-not (Test-Path -LiteralPath $claimPath)) { return $false }
    $claim = Get-Content -LiteralPath $claimPath -Raw | ConvertFrom-Json
    if ($claim.kind) { continue }
    $events = Join-Path $state ($key + '.events.jsonl')
    if (-not (Test-Path -LiteralPath $events) -or
        -not (Select-String -LiteralPath $events -Pattern '"type":"finished"' -Quiet)) {
      return $false
    }
  }
  # The old watcher has no drain command. A completed scan with time left in
  # its 20-second sleep is the one-time migration window.
  $age = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - [long]$checkpoint.startedAt
  return $age -ge 0 -and $age -lt 8000
}

$mutex = [Threading.Mutex]::new($false, 'Local\HstackHelpScoutWatcher')
$updateMutex = $null
$updateLocked = $false
$waitingFor = $null
try {
  if ($Action -eq 'update') {
    $updateMutex = [Threading.Mutex]::new($false, 'Local\HstackHelpScoutWatcherUpdate')
    try { $updateLocked = $updateMutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $updateLocked = $true }
    if (-not $updateLocked) { Write-Update 'Watcher update is already waiting for the queue.'; return }
  }
  while ($true) {
    $locked = $false
    try {
      try { $locked = $mutex.WaitOne(5000) } catch [Threading.AbandonedMutexException] { $locked = $true }
      if (-not $locked) { throw 'Another watcher control command is running.' }
      $receipt = Read-WatcherReceipt
      $watcher = Find-Watcher $receipt
      if ($Action -eq 'status') {
        if ($watcher) { Write-Output "Watcher running (PID $($watcher.Id), build $($receipt.Build))." }
        else { Write-Output 'Watcher is stopped.' }
        return
      }
      if ($Action -eq 'stop') {
        if ($watcher) {
          Stop-Process -InputObject $watcher
          if (-not $watcher.WaitForExit(5000)) { throw 'Watcher did not exit.' }
          Write-Output 'Watcher stopped.'
        } else { Write-Output 'Watcher is stopped.' }
        if ($receipt) { Remove-Item -LiteralPath $pidFile }
        return
      }
      if (-not $watcher) {
        if ($waitingFor -and -not $receipt) { Write-Update 'Watcher was stopped manually. Update cancelled.'; return }
        Start-Watcher (Resolve-LaunchSettings $receipt)
        return
      }
      if ($Action -eq 'start' -or $receipt.Build -eq (Get-WatcherBuild)) {
        Write-Update "Watcher running (PID $($watcher.Id), build $($receipt.Build))."
        return
      }
      if ($receipt.Drain -match '^watch-drain-[0-9a-f]{32}$') {
        $settings = Resolve-LaunchSettings $receipt
        $drainRequest = Join-Path $runDir $receipt.Drain
        if (-not (Test-Path -LiteralPath $drainRequest)) {
          New-Item -ItemType File -Path $drainRequest | Out-Null
        }
        Write-Update "Draining previous watcher (PID $($watcher.Id)) in background and starting new watcher (build $(Get-WatcherBuild))."
        Start-Sleep -Milliseconds 1500
        Start-Watcher $settings
        return
      } elseif (Test-LegacyIdle $watcher) {
        if ($waitingFor -ne $watcher.Id) {
          $null = Resolve-LaunchSettings $receipt
          $waitingFor = $watcher.Id
          Write-Update "Watcher update pending (PID $($watcher.Id)). Waiting for accepted jobs to finish."
        }
        Stop-Process -InputObject $watcher
        if (-not $watcher.WaitForExit(5000)) { throw 'Legacy watcher did not exit.' }
      }
    } finally {
      if ($locked) { $mutex.ReleaseMutex() }
    }
    Start-Sleep -Milliseconds 500
  }
} catch {
  if ($Action -eq 'update') {
    Add-Content -Encoding UTF8 -LiteralPath $updateLog -Value "[$([DateTime]::UtcNow.ToString('o'))] Update failed: $($_.Exception.Message)"
  }
  throw
} finally {
  if ($updateLocked) { $updateMutex.ReleaseMutex() }
  if ($updateMutex) { $updateMutex.Dispose() }
  $mutex.Dispose()
}
