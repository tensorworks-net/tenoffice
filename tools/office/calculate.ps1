# Has Excel calculate workbooks anew (.xlsx, .xlsb, .xls, .ods), unseen, and saves them as .xlsx with what came out. For test/formulas-random.corpus.ts --answers.
#
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File calculate.ps1 -From <directory> -To <directory>
param([Parameter(Mandatory)][string]$From, [Parameter(Mandatory)][string]$To)
$ErrorActionPreference = 'Stop'
if (Get-Process excel -ErrorAction SilentlyContinue) { throw 'excel is in use' }
New-Item -ItemType Directory -Force $To | Out-Null
Copy-Item "$From\*.json" $To
function Start-Excel {
  $new = New-Object -ComObject Excel.Application
  $new.AutomationSecurity = 3; $new.Visible = $false; $new.DisplayAlerts = $false; $new.AskToUpdateLinks = $false; $new.EnableEvents = $false
  $new
}
$excel = Start-Excel
$crashes = 0
try {
  foreach ($file in Get-ChildItem $From | Where-Object { $_.Extension -in '.xlsx', '.xlsb', '.xls', '.ods' -and -not (Test-Path "$To\$($_.BaseName).xlsx") }) {
    $began = Get-Date
    try { $book = $excel.Workbooks.Open($file.FullName, 0, $true) } catch {
      # A file can also end Excel, and then all others would look refused. After three times it is enough.
      $lives = try { [bool]$excel.Version } catch { $false }
      if ($lives) { "$($file.Name) refused"; continue }
      "$($file.Name) ends Excel"
      if (++$crashes -ge 3) { 'stopped: Excel ended three times'; break }
      Start-Sleep 2; $excel = Start-Excel; continue
    }
    # A key pressed anywhere can end a calculation halfway: it is asked for again, and what is not finished is not saved.
    $excel.CalculationInterruptKey = 0
    for ($try = 1; $try -le 5; $try++) {
      $excel.CalculateFullRebuild()
      for ($i = 0; $i -lt 50 -and $excel.CalculationState -ne 0; $i++) { Start-Sleep -Milliseconds 100 }
      if ($excel.CalculationState -eq 0) { break }
    }
    if ($excel.CalculationState -ne 0) { "$($file.Name) not finished"; $book.Close($false); continue }
    $book.SaveAs("$To\$($file.BaseName).xlsx", 51); $book.Close($false)
    "$($file.Name) $([int]((Get-Date) - $began).TotalMilliseconds) ms"
  }
} finally { try { $excel.Quit() } catch { }; [void][Runtime.InteropServices.Marshal]::ReleaseComObject($excel); [GC]::Collect() }
