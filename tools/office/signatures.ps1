# Asks Excel what each function takes: with how many arguments it reads a formula at all, and at which places it wants cells. A file with
# a formula that it does not read is refused as a whole. The answers are in src/sheets/formula/readable.ts.
#
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File signatures.ps1 -Names <file, a name a line> -To <file>
#
# A line for each: name, the counts of arguments (of 0 to 12) that it takes, and the places that want cells, both with commas. A function that it does not know has '?'.
param([Parameter(Mandatory)][string]$Names, [Parameter(Mandatory)][string]$To)
$ErrorActionPreference = 'Stop'
if (Get-Process excel -ErrorAction SilentlyContinue) { throw 'excel is in use' }
$excel = New-Object -ComObject Excel.Application
try {
  $excel.AutomationSecurity = 3; $excel.Visible = $false; $excel.DisplayAlerts = $false; $excel.EnableEvents = $false
  $book = $excel.Workbooks.Add(); $excel.Calculation = -4135; $cell = $book.Worksheets.Item(1).Range('H40')
  function Read-It([string]$formula) { try { $cell.Formula2 = $formula; $true } catch { $false } }
  $lines = foreach ($name in [IO.File]::ReadAllLines($Names)) {
    $counts = @(0..12 | Where-Object { Read-It "=$name($((@('A1:A3') * $_) -join ','))" })
    if (-not $counts.Count) { "$name - -"; continue }
    [void](Read-It "=$name($((@('A1:A3') * $counts[0]) -join ','))"); $cell.Calculate()
    if ($cell.Text -eq '#NAME?') { "$name ? ?"; continue }
    $most = ($counts | Where-Object { $_ -le 6 } | Select-Object -Last 1); if ($null -eq $most) { $most = $counts[0] }
    $cells = @(1..12 | Where-Object { $_ -le $most } | Where-Object { $at = $_; $list = @(1..$most | ForEach-Object { if ($_ -eq $at) { '1' } else { 'A1:A3' } }); -not (Read-It "=$name($($list -join ','))") })
    "$name $($counts -join ',') $(if ($cells.Count) { $cells -join ',' } else { '-' })"
  }
  [IO.File]::WriteAllLines($To, [string[]]$lines); $book.Close($false)
} finally { $excel.Quit(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($excel); [GC]::Collect() }
