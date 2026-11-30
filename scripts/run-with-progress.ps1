# run-with-progress.ps1 - run any command and push its progress to dsh-composer-progress.
#
# DSH only tells the plugin "tool started" and "tool finished"; output in between
# is not forwarded, so the progress has to be parsed by whoever runs the command.
# This wrapper is that layer.
#
#   .\run-with-progress.ps1 -Title "download xxx" -Command "curl -L -o out.zip https://..."
#
# It reads the command output line by line and reports:
#   1) "12/45", "12 of 45", "12 / 45"  -> done=12 total=45
#   2) "37%"                           -> done=37 total=100
#   3) nothing matched                 -> plugin shows an indeterminate bar
#
# On exit it reports done / error, so the final state is visible.

param(
  [string]$Title = '',
  [Parameter(Mandatory = $true)][string]$Command,
  [int]$Port = 0,
  [string]$Id = '',
  [string]$TitleFile = ''
)

$ErrorActionPreference = 'Continue'

# Chinese titles passed on the command line can get mangled by the console code page.
# Preferred: -TitleFile with a UTF-8 file. Fallback: TP_TITLE environment variable.
if ([string]::IsNullOrWhiteSpace($Title) -and $TitleFile -and (Test-Path -LiteralPath $TitleFile)) {
  $Title = [System.IO.File]::ReadAllText($TitleFile, [System.Text.Encoding]::UTF8).Trim()
}
if ([string]::IsNullOrWhiteSpace($Title) -and $env:TP_TITLE) { $Title = $env:TP_TITLE }
if ([string]::IsNullOrWhiteSpace($Title)) { $Title = 'task' }

function Resolve-Port {
  param([int]$Given)
  if ($Given -gt 0) { return $Given }
  if ($env:DSH_PORT) { return [int]$env:DSH_PORT }
  foreach ($p in 50795, 56576, 55316, 49459, 52105) {
    try {
      $r = Invoke-RestMethod -Uri "http://127.0.0.1:$p/dsh-composer-progress/state" -TimeoutSec 1
      if ($r.ok) { return $p }
    } catch { }
  }
  return 0
}

$port = Resolve-Port -Given $Port
if ($port -eq 0) {
  Write-Warning 'run-with-progress: task-progress port not found; running without progress'
}
if (-not $Id) {
  $Id = 'run-' + ([guid]::NewGuid().ToString('N').Substring(0, 8))
}

function Send-Report {
  param([double]$done, [double]$total, [string]$status)
  if ($port -eq 0) { return }
  try {
    $payload = @{ id = $Id; title = $Title; done = $done; total = $total; status = $status }
    $body = ($payload | ConvertTo-Json -Compress)
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($body)
    Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$port/dsh-composer-progress/report" -ContentType 'application/json; charset=utf-8' -Body $bytes -TimeoutSec 2 | Out-Null
  } catch { }
}

function Send-Finish {
  param([string]$status)
  if ($port -eq 0) { return }
  try {
    $body = (@{ id = $Id; status = $status } | ConvertTo-Json -Compress)
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($body)
    Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$port/dsh-composer-progress/finish" -ContentType 'application/json; charset=utf-8' -Body $bytes -TimeoutSec 2 | Out-Null
  } catch { }
}

Send-Report -done 0 -total 0 -status 'running'

$rePair = [regex]'([0-9]+(?:\.[0-9]+)?)\s*(?:/|of)\s*([0-9]+(?:\.[0-9]+)?)'
$rePct = [regex]'([0-9]{1,3}(?:\.[0-9]+)?)\s*%'

& cmd /c $Command 2>&1 | ForEach-Object {
  $line = [string]$_
  Write-Output $line
  $m = $rePair.Match($line)
  if ($m.Success) {
    $d = [double]$m.Groups[1].Value
    $t = [double]$m.Groups[2].Value
    if ($t -gt 0 -and $d -ge 0) { Send-Report -done $d -total $t -status 'running' }
    return
  }
  $p = $rePct.Match($line)
  if ($p.Success) {
    $v = [double]$p.Groups[1].Value
    if ($v -ge 0 -and $v -le 100) { Send-Report -done $v -total 100 -status 'running' }
  }
}

$code = $LASTEXITCODE
if ($code -eq 0) { Send-Finish -status 'done' } else { Send-Finish -status 'error' }
exit $code
