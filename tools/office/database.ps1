# Excel controls for the criteria in test/interop/sheets-database.ts.
# The workbook is new and never saved.
$ErrorActionPreference = 'Stop'
if (Get-Process EXCEL -ErrorAction SilentlyContinue) { throw 'Excel is in use' }
$excel = $books = $book = $sheet = $null
try {
  $excel = New-Object -ComObject Excel.Application
  $excel.AutomationSecurity = 3
  $excel.EnableEvents = $false
  $excel.DisplayAlerts = $false
  $excel.AskToUpdateLinks = $false
  $excel.Visible = $false
  $books = $excel.Workbooks
  $book = $books.Add(-4167)
  $sheet = $book.Worksheets.Item(1)
  "Excel $($excel.Version) build $($excel.Build)"
  $sheet.Range('J1').Value2 = 'Name'
  $sheet.Range('N1').Value2 = 'Weight'
  $names = 'Andy','Betty','Clara','Daniel','Eva','Frank','Greta','Harry','Irene'
  for ($i = 0; $i -lt $names.Count; $i++) {
    $sheet.Cells.Item($i + 2, 10).Value2 = $names[$i]
    $sheet.Cells.Item($i + 2, 14).Value2 = [double]($i + 29)
  }
  $sheet.Range('J56').Value2 = 'Name'
  $sheet.Range('N56').Value2 = 'Weight'
  $cases = [ordered]@{
    DAVERAGE = '[E-F].*', '#DIV/0!', '33'
    DCOUNT   = '[E,I].*', '0', '1'
    DCOUNTA  = '[E-F].*', '0', '1'
    DGET     = '[E].*', '#VALUE!', '33'
    DMAX     = '[E-F].*', '0', '33'
    DMIN     = '[E-F].*', '0', '33'
    DPRODUCT = '[E-F].*', '0', '33'
    DSTDEV   = '[E-F].*', '#DIV/0!', '#DIV/0!'
    DSTDEVP  = '[E-F].*', '#DIV/0!', '0'
    DSUM     = '[E,I].*', '0', '33'
    DVAR     = '[E,I].*', '#DIV/0!', '#DIV/0!'
    DVARP    = '[E,I].*', '#DIV/0!', '0'
  }
  foreach ($fn in $cases.Keys) {
    $pattern, $empty, $single = $cases[$fn]
    $sheet.Range('A6').Formula = '=' + $fn + '(J1:N10,"Weight",J56:N57)'
    foreach ($criterion in $pattern,'E*') {
      $sheet.Range('J57').Value2 = $criterion
      $sheet.Calculate()
      $expected = if ($criterion -eq 'E*') { $single } else { $empty }
      $result = $sheet.Range('A6').Text
      if ($result -ne $expected) { throw "$fn($criterion) gave $result, expected $expected" }
    }
  }
  "$($cases.Count) database functions matched both criteria"
} finally {
  try { if ($book) { $book.Close($false) } } finally {
    foreach ($o in $sheet,$book,$books) { if ($o) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($o) } }
    if ($excel) {
      $excel.Quit()
      [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($excel)
    }
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
  }
}
