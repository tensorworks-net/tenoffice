# Excel check for testEmptyCharts.odt. Construct both charts here, without opening the fixture.
$ErrorActionPreference = 'Stop'
if (Get-Process Excel -ErrorAction SilentlyContinue) { throw 'Excel is in use' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$folder = Join-Path ([IO.Path]::GetTempPath()) ('EmptyCharts-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $folder
$book = $excel = $null
try {
  $excel = New-Object -ComObject Excel.Application
  $excel.AutomationSecurity = 3
  $excel.Visible = $false
  $excel.DisplayAlerts = $false
  $excel.EnableEvents = $false
  $excel.AskToUpdateLinks = $false
  $book = $excel.Workbooks.Add(-4167)
  $sheet = $book.Worksheets.Item(1)
  $empty = $sheet.ChartObjects().Add(10, 10, 400, 300).Chart
  $sheet.Range('A1').Value2 = 'Date'
  $sheet.Range('B1').Value2 = 'High'
  $sheet.Range('C1').Value2 = 'Low'
  $sheet.Range('D1').Value2 = 'Close'
  foreach ($row in 2..5) {
    $sheet.Cells.Item($row, 1).Value2 = [double](43000 + $row)
    $sheet.Cells.Item($row, 2).Value2 = [double](30 + $row)
    $sheet.Cells.Item($row, 3).Value2 = [double](10 + $row)
    $sheet.Cells.Item($row, 4).Value2 = [double](20 + $row)
  }
  $sheet.Range('A2:A5').NumberFormat = 'yyyy-mm-dd'
  $stock = $sheet.ChartObjects().Add(20, 450, 400, 300).Chart
  $stock.SetSourceData($sheet.Range('A1:D5'), 2)
  $stock.ChartType = 88 # xlStockHLC
  if ($stock.SeriesCollection().Count -ne 3) { throw 'Expected 3 stock series' }
  foreach ($i in 1..3) { $null = $stock.SeriesCollection(1).Delete() }
  if ($empty.SeriesCollection().Count -or $stock.SeriesCollection().Count) { throw 'Expected two empty charts' }
  $file = Join-Path $folder 'empty.xlsx'
  $book.SaveAs($file, 51)
  $book.Close($false)
  $book = $null
  $zip = [IO.Compression.ZipFile]::OpenRead($file)
  try {
    $ns = 'http://schemas.openxmlformats.org/drawingml/2006/chart'
    foreach ($i in 1..2) {
      $reader = [IO.StreamReader]::new($zip.GetEntry("xl/charts/chart$i.xml").Open())
      try { [xml]$xml = $reader.ReadToEnd() } finally { $reader.Dispose() }
      $names = [Xml.XmlNamespaceManager]::new($xml.NameTable)
      $names.AddNamespace('c', $ns)
      $plot = $xml.SelectSingleNode('/c:chartSpace/c:chart/c:plotArea', $names)
      $path = if ($i -eq 1) { 'c:barChart[c:barDir/@val="col" and c:grouping/@val="clustered"]' }
              else { 'c:stockChart[c:hiLowLines]' }
      if (-not $plot.SelectSingleNode("$path[not(c:ser) and count(c:axId)=2]", $names)) {
        throw "Unexpected plot $i. $($plot.OuterXml)"
      }
    }
    "Excel $($excel.Version) build $($excel.Build) kept both empty plots, stock hiLowLines and both axis IDs"
  } finally { $zip.Dispose() }
} finally {
  try {
    try { if ($book) { $book.Close($false) } } finally {
      if ($excel) { $excel.Quit()
        [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($excel)
      }
    }
  } finally { Remove-Item -LiteralPath $folder -Recurse -Force }
}
