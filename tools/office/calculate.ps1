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
    # A key pressed anywhere can end a calculation halfway: it is asked for again, and what is not finished is not saved.
    $excel.CalculationInterruptKey = 0
    for ($try = 1; $try -le 5; $try++) {
      $excel.CalculateFullRebuild()
      for ($i = 0; $i -lt 50 -and $excel.CalculationState -ne 0; $i++) { Start-Sleep -Milliseconds 100 }
      if ($excel.CalculationState -eq 0) { break }
    }
    if ($excel.CalculationState -ne 0) { "$($file.Name) not finished"; $book.Close($false); continue }
    $book.SaveAs("$To\$($file.Name)", 51); $book.Close($false)
    "$($file.Name) $([int]((Get-Date) - $began).TotalMilliseconds) ms"
  }
} finally { $excel.Quit(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($excel); [GC]::Collect() }
