# How high the rows of workbooks are in Excel, and their margins and paper: rows.ps1 -From <dir> [-Rows 32] [-Texts]
#   -Texts: each with the text of its first cell, "text=height", of all rows that are used. Excel measures the first thousand when it opens a file.
param([string]$App = 'excel', [Parameter(Mandatory)][string]$From, [int]$Rows = 32, [switch]$Texts)
for ($t = 0; ($t -lt 40) -and (Get-Process excel -ErrorAction SilentlyContinue); $t++) { Start-Sleep -Milliseconds 500 }
if (Get-Process excel -ErrorAction SilentlyContinue) { throw 'excel is in use' }
$e = New-Object -ComObject Excel.Application; $e.Visible = $false; $e.DisplayAlerts = $false; $e.AutomationSecurity = 3; $e.EnableEvents = $false; $e.AskToUpdateLinks = $false
try { foreach ($f in Get-ChildItem $From -File | Where-Object { $_.Extension -match 'xls' } | Sort-Object Name) {
  $b = $e.Workbooks.Open($f.FullName, 0, $true); $s = $b.Worksheets.Item(1); $p = $s.PageSetup
  "== $($f.Name)|standard $($s.StandardHeight)|margins $($p.LeftMargin) $($p.RightMargin) $($p.TopMargin) $($p.BottomMargin) $($p.HeaderMargin) $($p.FooterMargin)|paper $($p.PaperSize)"
  $last = if ($Texts) { $s.UsedRange.Rows.Count } else { $Rows }
  for ($i = 1; $i -le $last; $i++) { if ($Texts) { "$($s.Cells.Item($i, 1).Value2)=$($s.Rows.Item($i).RowHeight)" } else { "$i=$($s.Rows.Item($i).RowHeight)" } }
  $b.Close($false) } } finally { $e.Quit(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($e) }
