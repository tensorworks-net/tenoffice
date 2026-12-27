# Use only the generated inputs from deleted-sheets.ts. Compare to files
# created by deleting the referenced sheet in Excel itself.
$ErrorActionPreference = 'Stop'
if (Get-Process EXCEL -ErrorAction SilentlyContinue) { throw 'Excel is in use' }

function Read-DeletedReferences($books, $path) {
  $opened = $null
  try {
    $opened = $books.Open($path, 0, $true)
    $first = $opened.Worksheets.Item(1)
    foreach ($address in 'A1', 'A2', 'A3') { [string]$first.Range($address).Formula2 }
  } finally {
    if ($opened) {
      $opened.Close($false)
      [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($opened)
    }
  }
}

$dir = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([IO.Path]::GetRandomFileName()))
$excel = $books = $book = $null
try {
  $excel = New-Object -ComObject Excel.Application
  $excel.AutomationSecurity = 3
  $excel.EnableEvents = $false
  $excel.DisplayAlerts = $false
  $excel.AskToUpdateLinks = $false
  $excel.Visible = $false
  $books = $excel.Workbooks
  Write-Output "Excel $($excel.Version) build $($excel.Build)"
  $formats = [ordered]@{ xls = 56; xlsb = 50; xlsx = 51 }
  foreach ($ext in $formats.Keys) {
    $inputFile = Join-Path $dir.FullName "generated.$ext"
    [IO.File]::WriteAllBytes($inputFile, [Convert]::FromBase64String([Console]::ReadLine()))
    $native = Join-Path $dir.FullName "native.$ext"
    $book = $books.Add(-4167)
    $sheet = $book.Worksheets.Item(1)
    $other = $book.Worksheets.Add()
    $other.Name = 'Before'
    $sheet.Range('A1').Formula2 = '=Before!A6'
    $sheet.Range('A2').Formula2 = '=Before!$E$59'
    $sheet.Range('A3').Formula2 = '=SUM(Before!A1:B2,5)'
    $other.Delete()
    $book.SaveAs($native, $formats[$ext])
    $book.Close($false)
    foreach ($o in $sheet,$other,$book) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($o) }
    $book = $null
    $expected = (Read-DeletedReferences $books $native) -join ', '
    $actual = (Read-DeletedReferences $books $inputFile) -join ', '
    if ($expected -cne $actual -or !$actual) { throw "$ext differs. Expected $expected and read $actual" }
    Write-Output "$ext matches $actual"
  }
  $inputFile = Join-Path $dir.FullName 'generated.ods'
  [IO.File]::WriteAllBytes($inputFile, [Convert]::FromBase64String([Console]::ReadLine()))
  $book = $books.Open($inputFile, 0, $true)
  $sheet = $book.Worksheets.Item(1)
  $excel.CalculateFull()
  for ($row = 1; $row -le 7; $row++) {
    $expected = if ($row -eq 1) { 0 } else { 55 }
    $cell = $sheet.Cells.Item($row, 1)
    if ($cell.HasFormula -or $cell.Value2 -ne $expected) { throw "Unexpected result in ODS cell A$row" }
  }
  if ($sheet.Range('A8').Formula -cne '=#REF!' -or $sheet.Range('A9').Formula -cne '=#REF!+1' -or
      $sheet.Range('A10').Formula -cne '=SUM(#REF!)' -or $sheet.Range('A11').Value2 -cne '[.A#REF!]') {
    throw 'A full reference error or quoted text changed'
  }
  Write-Output 'ODS matched seven broken addresses, three formula errors and a quoted address'
  $book.Close($false)
  foreach ($o in $cell,$sheet,$book) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($o) }
  $book = $null
} finally {
  try {
    try { if ($book) { $book.Close($false) } } finally {
      if ($books) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($books) }
      if ($excel) {
        $excel.Quit()
        [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($excel)
      }
      [GC]::Collect()
      [GC]::WaitForPendingFinalizers()
    }
  } finally { Remove-Item -LiteralPath $dir.FullName -Recurse -Force }
}
