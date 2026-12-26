# Has Excel calculate workbooks anew, unseen, and saves them with what came out. For test/formulas-random.corpus.ts --answers.
#
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File calculate.ps1 -From <directory> -To <directory>
param([Parameter(Mandatory)][string]$From, [Parameter(Mandatory)][string]$To)
$ErrorActionPreference = 'Stop'
if (Get-Process excel -ErrorAction SilentlyContinue) { throw 'excel is in use' }
New-Item -ItemType Directory -Force $To | Out-Null
Copy-Item "$From\*.json" $To
$excel = New-Object -ComObject Excel.Application
try {
  $excel.AutomationSecurity = 3; $excel.Visible = $false; $excel.DisplayAlerts = $false; $excel.AskToUpdateLinks = $false; $excel.EnableEvents = $false
  foreach ($file in Get-ChildItem $From -Filter *.xlsx | Where-Object { -not (Test-Path "$To\$($_.Name)") }) {
    $began = Get-Date
    try { $book = $excel.Workbooks.Open($file.FullName, 0, $true) } catch { "$($file.Name) refused"; continue }
    $excel.CalculateFullRebuild(); $book.SaveAs("$To\$($file.Name)", 51); $book.Close($false)
    "$($file.Name) $([int]((Get-Date) - $began).TotalMilliseconds) ms"
  }
} finally { $excel.Quit(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($excel); [GC]::Collect() }
