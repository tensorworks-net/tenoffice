# Independent Excel 2021 controls for the broken sum in rhbz#1390776.
# Build a local XML Spreadsheet 2003 document for each case.
$ErrorActionPreference = 'Stop'
if (Get-Process EXCEL -ErrorAction SilentlyContinue) { throw 'Excel is in use' }
$dir = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([IO.Path]::GetRandomFileName()))
$excel = $books = $book = $sheet = $null
try {
  $excel = New-Object -ComObject Excel.Application
  $excel.AutomationSecurity = 3
  $excel.EnableEvents = $false
  $excel.DisplayAlerts = $false
  $excel.AskToUpdateLinks = $false
  $excel.Visible = $false
  $books = $excel.Workbooks
  "Excel $($excel.Version) build $($excel.Build)"
  $ns = 'urn:schemas-microsoft-com:office:spreadsheet'
  $head = '<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?>' +
    '<Workbook xmlns="' + $ns + '" xmlns:ss="' + $ns + '"><Worksheet ss:Name="Sheet1"><Table>'
  $rows = '<Row><Cell><Data ss:Type="Number">1</Data></Cell></Row>' * 27
  $cache = '<Data ss:Type="Number">10</Data>', '<Data ss:Type="Boolean">1</Data>',
    '<Data ss:Type="String">prior</Data>', '<Data ss:Type="Error">#N/A</Data>',
    '<Data ss:Type="DateTime">2021-07-27T00:00:00</Data>', ''
  $cases = [ordered]@{
    '=sum(R[-10]C:R[-5]C)' = 6
    '=SUM(2,,3)' = 5
    '=LEN(&quot;xyz))&quot;)' = 5
    '=sum(R[-10]C:R[-5]C' = $null
    '=SUM(1))' = $null
    '=1+' = $null
    '=COUNTIF(1,2)' = $null
  }
  $i = 0
  foreach ($formula in $cases.Keys) {
    $i++
    $file = Join-Path $dir.FullName "probe-$i.xml"
    $cells = -join ($cache | ForEach-Object { '<Cell ss:Formula="' + $formula + '">' + $_ + '</Cell>' })
    $xml = $head + $rows + '<Row>' + $cells + '</Row></Table></Worksheet></Workbook>'
    [IO.File]::WriteAllText($file, $xml, [Text.UTF8Encoding]::new($false))
    $book = $books.Open($file, 0, $true)
    $sheet = $book.Worksheets.Item(1)
    $excel.CalculateFull()
    if ($null -ne $cases[$formula]) {
      if (!$sheet.Range('A28').HasFormula -or $sheet.Range('A28').Value2 -ne $cases[$formula]) {
        throw "Valid formula changed in $formula"
      }
    } else {
      if ($sheet.Range('A28:F28').HasFormula -ne $false -or $sheet.Range('A28').Value2 -ne 10 -or
          $sheet.Range('B28').Value2 -ne $true -or $sheet.Range('C28').Text -ne '' -or
          $sheet.Range('D28').Text -ne '#N/A' -or $sheet.Range('E28').Value2 -ne 44404 -or
          $sheet.Range('F28').Text -ne '') { throw "Unexpected fallback in $formula" }
    }
    $book.Close($false)
    foreach ($o in $sheet,$book) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($o) }
    $sheet = $book = $null
  }
  "$i XML workbooks matched"
} finally {
  try {
    try { if ($book) { $book.Close($false) } } finally {
      foreach ($o in $sheet,$book,$books) { if ($o) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($o) } }
      if ($excel) {
        $excel.Quit()
        [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($excel)
      }
      [GC]::Collect()
      [GC]::WaitForPendingFinalizers()
    }
  } finally { Remove-Item -LiteralPath $dir.FullName -Recurse -Force }
}
