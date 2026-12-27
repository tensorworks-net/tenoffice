# Use only the synthetic workbook from cached-strings.ts.
# ./dev env NOVA_KEYSTORE=0 DBUS_SESSION_BUS_ADDRESS=unix:path=/dev/null node tools/office/cached-strings.ts | powershell.exe -NoProfile -NonInteractive -Command "$(cat tools/office/cached-strings.ps1)" | ./dev env NOVA_KEYSTORE=0 DBUS_SESSION_BUS_ADDRESS=unix:path=/dev/null node tools/office/cached-strings.ts --check
$ErrorActionPreference = 'Stop'
if (Get-Process EXCEL -ErrorAction SilentlyContinue) { throw 'Excel is in use' }
$data = [Convert]::FromBase64String([Console]::ReadLine())
$dir = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([IO.Path]::GetRandomFileName()))
$source = Join-Path $dir.FullName 'input.xls'
$output = Join-Path $dir.FullName 'output.xls'
$excel = $books = $blank = $book = $sheet = $null
try {
  [IO.File]::WriteAllBytes($source, $data)
  $excel = New-Object -ComObject Excel.Application
  $excel.AutomationSecurity = 3
  $excel.DisplayAlerts = $false
  $excel.EnableEvents = $false
  $excel.AskToUpdateLinks = $false
  $excel.Visible = $false
  $books = $excel.Workbooks
  $blank = $books.Add(-4167)
  $excel.Calculation = -4135
  $book = $books.Open($source, 0, $true)
  $sheet = $book.Worksheets.Item(1)
  $text = @(('x' * 8221), ([string][char]255 * 8222), ('y' * 32767), ([string][char]0x4e2d * 4110),
    ([string][char]0x4e2d * 4111), ('z' + ([char]::ConvertFromUtf32(0x1f600) * 16383)), ([char]::ConvertFromUtf32(0x1f600) * 16383))
  foreach ($stage in 'cached','calculated') {
    if ($stage -eq 'calculated') { $excel.CalculateFull() }
    $control = if ($stage -eq 'cached') { 37 } else { 2 }
    if ($sheet.Range('C1').Value2 -ne $control) { throw "$stage check ran at the wrong calculation state" }
    for ($i = 0; $i -lt $text.Length; $i++) {
      $row = $i + 1
      $a = $sheet.Range("A$row").Value2
      $b = $sheet.Range("B$row").Value2
      if ($a -cne $text[$i] -or $b -cne $text[$i] -or $sheet.Range("B$row").Formula -ne "=A$row") {
        throw "$stage row $row returned $($a.Length) and $($b.Length), expected $($text[$i].Length)"
      }
    }
  }
  $book.SaveAs($output, 56)
  $book.Close($false)
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($book)
  $book = $null
  [Console]::Error.WriteLine("Excel $($excel.Version) build $($excel.Build) opened, checked cached results, recalculated and saved the workbook")
  [Convert]::ToBase64String([IO.File]::ReadAllBytes($output))
} finally {
  try {
    try { if ($book) { $book.Close($false) } } finally {
      if ($blank) { $blank.Close($false) }
      foreach ($ref in $sheet,$book,$blank,$books) {
        if ($ref) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($ref) }
      }
      if ($excel) {
        $excel.Quit()
        [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($excel)
      }
      [GC]::Collect()
      [GC]::WaitForPendingFinalizers()
    }
  } finally { Remove-Item -LiteralPath $dir.FullName -Recurse -Force }
}
