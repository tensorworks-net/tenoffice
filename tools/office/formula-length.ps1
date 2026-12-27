# Use only the synthetic workbook from formula-length.ts.
# ./dev env NOVA_KEYSTORE=0 DBUS_SESSION_BUS_ADDRESS=unix:path=/dev/null node tools/office/formula-length.ts | powershell.exe -NoProfile -NonInteractive -Command "$(cat tools/office/formula-length.ps1)" | ./dev env NOVA_KEYSTORE=0 DBUS_SESSION_BUS_ADDRESS=unix:path=/dev/null node tools/office/formula-length.ts --check
$ErrorActionPreference = 'Stop'
if (Get-Process EXCEL -ErrorAction SilentlyContinue) { throw 'Excel is in use' }
$data = [Convert]::FromBase64String([Console]::ReadLine())
$dir = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([IO.Path]::GetRandomFileName()))
$source = Join-Path $dir.FullName 'input.xlsx'
$output = Join-Path $dir.FullName 'output.xlsx'
$excel = $books = $book = $sheet = $null
try {
  [IO.File]::WriteAllBytes($source, $data)
  $excel = New-Object -ComObject Excel.Application
  $excel.AutomationSecurity = 3
  $excel.DisplayAlerts = $false
  $excel.EnableEvents = $false
  $excel.AskToUpdateLinks = $false
  $excel.Visible = $false
  $books = $excel.Workbooks
  $book = $books.Open($source, 0, $true)
  $sheet = $book.Worksheets.Item(1)
  $excel.CalculateFull()
  if ($sheet.Range('A1').Value2 -ne 1930864179960 -or $sheet.Range('A2').Value2 -ne 9000) {
    throw 'Recalculation lost a cached answer'
  }
  if ($sheet.Range('A3').Value2 -ne 17204 -or $sheet.Range('A4').Value2 -ne 'a&"b"') {
    throw 'Recalculation lost the cached answer to an unsupported formula'
  }
  $long = ((('+1' * 128) + [char]10) * 255).Substring(0, 32767)
  if ($sheet.Range('C1').Value2 -cne $long -or $sheet.Range('C2').Value2 -cne ('x' * 32766)) {
    throw 'Long text was not limited at a character boundary'
  }
  $sheet.Range('B1').Formula2 = '=2+3'
  $sheet.Range('D1').Value2 = 'new value'
  $sheet.Calculate()
  $book.SaveAs($output, 51)
  $book.Close($false)
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($book)
  $book = $null
  [Console]::Error.WriteLine("Excel $($excel.Version) build $($excel.Build) opened, recalculated, edited and saved the workbook")
  [Convert]::ToBase64String([IO.File]::ReadAllBytes($output))
} finally {
  try {
    try { if ($book) { $book.Close($false) } } finally {
      foreach ($ref in $sheet,$book,$books) {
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
