param(
  [ValidateRange(0, 120)][int]$WaitSeconds = 0,
  [long]$ChromeWindowHandle = 0,
  [int]$RequestProcessId = 0,
  [switch]$WatchRequest,
  [switch]$SignalReady,
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$allChromeProcesses = @()
$chromeProcesses = @()
function Stop-ConsentCheck([string]$Code, [string]$Summary, [string[]]$Actions, [int]$ExitCode) {
  [pscustomobject]@{ status = 'error'; code = $Code; summary = $Summary; retryable = $false;
    next_actions = $Actions; dialog = 'Allow remote debugging?';
    diagnostics = @{ waitSeconds = $WaitSeconds; requestProcessId = $RequestProcessId;
      helperProcessId = $PID; helperSessionId = (Get-Process -Id $PID).SessionId;
      chromeProcessCount = @($allChromeProcesses).Count; visibleWindowCount = @($chromeProcesses).Count;
      chromeProcesses = @($allChromeProcesses | ForEach-Object { @{ processId = $_.Id; sessionId = $_.SessionId; mainWindowHandle = $_.MainWindowHandle.ToInt64() } }) } } | ConvertTo-Json -Compress -Depth 5
  exit $ExitCode
}
trap {
  Stop-ConsentCheck 'UI_AUTOMATION_FAILED' $_.Exception.Message @('Inspect this UI Automation error; do not retry unchanged or switch browsers automatically.') 20
}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
if (-not ('HstackChromeConsent.NativeWindow' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;

namespace HstackChromeConsent {
  public static class NativeWindow {
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr window, uint command);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc enumProc, IntPtr lParam);
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
    [DllImport("user32.dll", SetLastError = true)] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll", SetLastError = true)] public static extern bool SetThreadDesktop(IntPtr hDesktop);

    public static void AttachToInputDesktop() {
      try {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        if (hDesk != IntPtr.Zero) SetThreadDesktop(hDesk);
      } catch {}
    }

    public static List<IntPtr> GetVisibleWindowsForPids(int[] pids) {
      var set = new HashSet<int>(pids);
      var list = new List<IntPtr>();
      var t = new System.Threading.Thread(() => {
        try {
          IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
          if (hDesk != IntPtr.Zero) SetThreadDesktop(hDesk);
        } catch {}
        EnumWindows((hWnd, lParam) => {
          uint pid;
          GetWindowThreadProcessId(hWnd, out pid);
          if (set.Contains((int)pid) && IsWindowVisible(hWnd)) {
            list.Add(hWnd);
          }
          return true;
        }, IntPtr.Zero);
      });
      t.SetApartmentState(System.Threading.ApartmentState.STA);
      t.Start();
      t.Join();
      return list;
    }
  }
}
'@
}
$deadline = [DateTime]::UtcNow.AddSeconds($WaitSeconds)
$clickAttempts = 0
$approvedDialogs = @()
$readySent = $false
do {
  [HstackChromeConsent.NativeWindow]::AttachToInputDesktop()
  $candidates = @()
  $matchedHandles = [System.Collections.Generic.HashSet[IntPtr]]::new()
  if ($RequestProcessId -gt 0 -and -not (Get-Process -Id $RequestProcessId -ErrorAction SilentlyContinue)) {
    if ($approvedDialogs.Count -gt 0) { exit 0 }
    Stop-ConsentCheck 'REQUEST_PROCESS_EXITED' 'The requesting process has exited; no consent watcher is needed.' @('Read the provider result/error before starting a new connection attempt.') 12
  }
  $desktopSession = (Get-Process -Id $PID).SessionId
  $allChromeProcesses = @(Get-Process chrome -ErrorAction SilentlyContinue | Where-Object SessionId -eq $desktopSession)
  if (-not $allChromeProcesses.Count) {
    Stop-ConsentCheck 'CHROME_NOT_RUNNING' 'No Chrome process is visible to this desktop session.' @('Open the intended existing Chrome profile, then create the direct DevTools connection request.') 10
  }
  $chromePids = @($allChromeProcesses.Id)
  $windowHandles = [HstackChromeConsent.NativeWindow]::GetVisibleWindowsForPids($chromePids)
  $chromeProcesses = @($allChromeProcesses | Where-Object { $_.MainWindowHandle -ne 0 })

  if ($ChromeWindowHandle -ne 0 -and -not ($windowHandles | Where-Object { $_.ToInt64() -eq $ChromeWindowHandle }) -and -not ($chromeProcesses | Where-Object { $_.MainWindowHandle.ToInt64() -eq $ChromeWindowHandle })) {
    Stop-ConsentCheck 'CHROME_WINDOW_NOT_FOUND' 'The requested Chrome window handle is not present.' @('Refresh the intended Chrome window handle; do not reuse a stale handle.') 13
  }

  if ($SignalReady -and -not $readySent -and ($windowHandles.Count -gt 0 -or $chromeProcesses.Count -gt 0)) {
    [pscustomobject]@{ code = 'CONSENT_READY'; sessionId = $desktopSession;
      visibleWindowCount = [Math]::Max($windowHandles.Count, $chromeProcesses.Count) } | ConvertTo-Json -Compress
    $readySent = $true
  }

  $testHandles = [System.Collections.Generic.HashSet[IntPtr]]::new()
  foreach ($h in $windowHandles) { [void]$testHandles.Add($h) }
  foreach ($cp in $chromeProcesses) { if ($cp.MainWindowHandle -ne 0) { [void]$testHandles.Add([IntPtr]$cp.MainWindowHandle) } }

  foreach ($winHandle in $testHandles) {
    if ($ChromeWindowHandle -ne 0 -and $winHandle.ToInt64() -ne $ChromeWindowHandle) { continue }
    $popupHandle = [HstackChromeConsent.NativeWindow]::GetWindow($winHandle, 6)
    $evalHandles = if ($popupHandle -ne [IntPtr]::Zero -and $popupHandle -ne $winHandle) { @($popupHandle, $winHandle) } else { @($winHandle) }
    foreach ($hToEval in $evalHandles) {
      try {
        $popup = [System.Windows.Automation.AutomationElement]::FromHandle($hToEval)
        if (-not $popup -or $chromePids -notcontains $popup.Current.ProcessId -or
            $popup.Current.Name -cne 'Allow remote debugging?' -or $popup.Current.IsOffscreen -or -not $popup.Current.IsEnabled) { continue }
        $buttonCondition = [System.Windows.Automation.PropertyCondition]::new(
          [System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)
        $buttons = $popup.FindAll([System.Windows.Automation.TreeScope]::Descendants, $buttonCondition)
        $allowButtons = @($buttons | Where-Object { $_.Current.Name -ceq 'Allow' -and $_.Current.IsEnabled -and -not $_.Current.IsOffscreen })
        $names = @($buttons | ForEach-Object { $_.Current.Name })
        if ($allowButtons.Count -ne 1 -or ($names -cnotcontains 'Cancel' -and $names -cnotcontains 'Turn off in settings')) { continue }
        if (-not $matchedHandles.Add($hToEval)) { continue }
        $candidates += [pscustomobject]@{ processId = $popup.Current.ProcessId; popupHandle = $hToEval; button = $allowButtons[0] }
      } catch {}
    }
  }

  if ($candidates.Count -eq 0 -and $ChromeWindowHandle -eq 0) {
    try {
      $dialogCondition = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty, 'Allow remote debugging?')
      $directDialogs = [System.Windows.Automation.AutomationElement]::RootElement.FindAll(
        [System.Windows.Automation.TreeScope]::Children, $dialogCondition)
      foreach ($dlg in $directDialogs) {
        if ($chromePids -notcontains $dlg.Current.ProcessId) { continue }
        if ($dlg.Current.IsOffscreen -or -not $dlg.Current.IsEnabled) { continue }
        $buttonCondition = [System.Windows.Automation.PropertyCondition]::new(
          [System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)
        $buttons = $dlg.FindAll([System.Windows.Automation.TreeScope]::Descendants, $buttonCondition)
        $allowButtons = @($buttons | Where-Object { $_.Current.Name -ceq 'Allow' -and $_.Current.IsEnabled -and -not $_.Current.IsOffscreen })
        $names = @($buttons | ForEach-Object { $_.Current.Name })
        if ($allowButtons.Count -ne 1 -or $names -cnotcontains 'Cancel' -or $names -cnotcontains 'Turn off in settings') { continue }
        $candidates += [pscustomobject]@{ processId = $dlg.Current.ProcessId; popupHandle = [IntPtr]$dlg.Current.NativeWindowHandle; button = $allowButtons[0] }
      }
    } catch {}
  }

  if ($candidates.Count -eq 0 -and -not $windowHandles.Count -and -not $chromeProcesses.Count) {
    if ([DateTime]::UtcNow -lt $deadline) {
      Start-Sleep -Milliseconds 250
      continue
    }
    Stop-ConsentCheck 'NO_VISIBLE_CHROME_WINDOW' 'This helper cannot observe a Chrome main window; this does not prove no window exists elsewhere.' @(
      'Compare helperSessionId with Chrome sessionIds. Verify the helper has access to the same interactive desktop as the intended Chrome profile.',
      'If an interactive terminal can see the window but the agent cannot, use a host helper authorized for that desktop; do not disable sandboxing or switch browsers automatically.',
      'Retry only after desktop/window visibility changes, not by repeating the same watcher.'
    ) 11
  }
  if ($candidates.Count -gt 1) { Stop-ConsentCheck 'AMBIGUOUS_CONSENT_DIALOG' 'Multiple matching dialogs; no click issued.' @('Scope the intended request with -ChromeWindowHandle.') 14 }
  if ($candidates.Count -eq 1) {
    if ($clickAttempts -ge 3) { Stop-ConsentCheck 'CONSENT_DIALOG_LIMIT' 'Consent invocation limit reached for this request.' @('Inspect competing connections; do not restart the same watcher unchanged.') 15 }
    $candidate = $candidates[0]
    if ($DryRun) {
      [pscustomobject]@{ status = 'matched'; code = 'CONSENT_DRY_RUN'; processId = $candidate.processId;
        popupHandle = $candidate.popupHandle.ToInt64() } | ConvertTo-Json -Compress
      exit 0
    }
    if ($SignalReady) { '{"code":"CONSENT_DIALOG_FOUND"}' }
    $invoke = $candidate.button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
    $invoke.Invoke()
    if ($SignalReady) { '{"code":"CONSENT_ALLOW_INVOKED"}' }
    $clickAttempts++
    $closed = $false
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
      if (-not [HstackChromeConsent.NativeWindow]::IsWindow($candidate.popupHandle)) { $closed = $true; break }
      try {
        if ($candidate.button.Current.IsOffscreen) { $closed = $true; break }
        $remaining = [System.Windows.Automation.AutomationElement]::FromHandle($candidate.popupHandle)
        if (-not $remaining -or $remaining.Current.IsOffscreen) { $closed = $true; break }
      } catch [System.Windows.Automation.ElementNotAvailableException] { $closed = $true; break }
      catch { $closed = $true; break }
      Start-Sleep -Milliseconds 100
    }
    if (-not $closed -and $clickAttempts -lt 3 -and [DateTime]::UtcNow -lt $deadline) { continue }
    if ($closed) {
      $approvedDialogs += $candidate.popupHandle.ToInt64()
      # A connection can present a second native consent popup. Stay in this one
      # bounded watcher briefly and revalidate it, rather than respawning helpers.
      $additionalConsent = $false
      $quietDeadline = [DateTime]::UtcNow.AddSeconds(3)
      while ([DateTime]::UtcNow -lt $quietDeadline) {
        Start-Sleep -Milliseconds 100
        $currentChrome = Get-Process -Id $candidate.processId -ErrorAction SilentlyContinue
        if (-not $currentChrome -or $currentChrome.MainWindowHandle -eq 0) { break }
        $nextPopupHandle = [HstackChromeConsent.NativeWindow]::GetWindow($currentChrome.MainWindowHandle, 6)
        if ($nextPopupHandle -eq [IntPtr]::Zero) { continue }
        try {
          $nextPopup = [System.Windows.Automation.AutomationElement]::FromHandle($nextPopupHandle)
          if ($nextPopup.Current.ProcessId -eq $candidate.processId -and $nextPopup.Current.Name -ceq 'Allow remote debugging?' -and
              -not $nextPopup.Current.IsOffscreen -and $nextPopup.Current.IsEnabled) { $additionalConsent = $true; break }
        } catch [System.Windows.Automation.ElementNotAvailableException] { continue }
      }
      if ($additionalConsent) {
        if ($clickAttempts -ge 3 -or [DateTime]::UtcNow -ge $deadline) {
          Stop-ConsentCheck 'CONSENT_DIALOG_LIMIT' 'Additional consent remains after the bounded dialog limit.' @('Inspect competing connections and the current dialog before retrying; do not start another unchanged watcher.') 15
        }
        continue
      }
      [pscustomobject]@{ status = 'clicked'; code = 'CONSENT_APPROVED'; dialog = 'Allow remote debugging?'; button = 'Allow';
        processId = $candidate.processId; popupHandle = $candidate.popupHandle.ToInt64(); closed = $true; attempts = $clickAttempts;
        dialogsHandled = $approvedDialogs.Count;
        next_actions = @('Continue the pending DevTools connection and verify list_pages.'); retryable = $false } | ConvertTo-Json -Compress
      if ($WatchRequest -and $RequestProcessId -gt 0 -and [DateTime]::UtcNow -lt $deadline) { continue }
      exit 0
    }
    Stop-ConsentCheck 'CONSENT_CLICK_UNCONFIRMED' 'Allow was invoked but dialog closure was not confirmed.' @('Inspect the current dialog and requesting process before retrying.') 2
  }
  if ([DateTime]::UtcNow -ge $deadline) { break }
  Start-Sleep -Milliseconds 250
} while ($true)
if ($approvedDialogs.Count -gt 0) { exit 0 }
Stop-ConsentCheck 'CONSENT_DIALOG_NOT_FOUND' 'No matching Chrome remote-debugging consent dialog was observed.' @(
  'This helper does not create a debugging request. Start a direct chrome-devtools connection in the active harness.',
  'If a connection is already authorized, verify it with list_pages instead of waiting for a new dialog.',
  'Do not rerun the unchanged watcher. Retry only after the connection or window state changes.'
) 1
