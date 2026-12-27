# Use a new unsaved workbook. The input formulas are synthetic and fixed.
# powershell.exe -NoProfile -NonInteractive -Command "$(cat tools/office/complex.ps1)" | ./dev node tools/office/complex.ts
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
  [Console]::Error.WriteLine("Excel $($excel.Version) build $($excel.Build)")
  $formulas = @(
    'COMPLEX(-5,12,"i")',
    'IMABS("-5+12i")',
    'IMAGINARY("-5+12i")',
    'IMARGUMENT("-5+12i")',
    'IMCONJUGATE("-5+12i")',
    'IMCOS("-5+12i")',
    'IMCOSH("-5+12i")',
    'IMCOT("-5+12i")',
    'IMCSC("-5+12i")',
    'IMCSCH("-5+12i")',
    'IMDIV("-5+12i","3+4i")',
    'IMEXP("-5+12i")',
    'IMLN("-5+12i")',
    'IMLOG10("-5+12i")',
    'IMLOG2("-5+12i")',
    'IMPOWER("-5+12i",3)',
    'IMPRODUCT("-5+12i","3+4i")',
    'IMREAL("-5+12i")',
    'IMSEC("-5+12i")',
    'IMSECH("-5+12i")',
    'IMSIN("-5+12i")',
    'IMSINH("-5+12i")',
    'IMSQRT("-5+12i")',
    'IMSUB("-5+12i","3+4i")',
    'IMSUM("-5+12i","3+4i")',
    'IMTAN("-5+12i")'
  )
  for ($i = 0; $i -lt $formulas.Count; $i++) { $sheet.Cells.Item($i+1, 10).Formula2 = '=' + $formulas[$i] }
  $sheet.Range('K1').Formula2 = '=ABS(1.96558744649466-IMREAL(J4))'
  $sheet.Range('K2').Formula2 = '=ABS(39.8154332247249-IMAGINARY(J7))'
  $sheet.Range('K3').Formula2 = '=ABS(-828-IMAGINARY(J16))'
  $n = 1200
  $numerators = '1','"3+4i"','"-5+12i"','"0.121-0.36i"','"2.881+9.101i"','"-1.75i"'
  $matrix = New-Object 'Object[,]' $n,8
  for ($i = 0; $i -lt $n; $i++) {
    $x = [double]((43 * $i + 3) % 79 - 39)
    $y = [double]((31 * $i + 5) % 67 - 33)
    if ($i -ge 600) { $x /= 7; $y /= 11 }
    if ($i -eq 0) { $x = -5; $y = 12 }
    if ($x -eq 0 -and $y -eq 0) { $x = 1 }
    $matrix[$i,0] = $x
    $matrix[$i,1] = $y
    $r = $i + 1
    for ($j = 0; $j -lt $numerators.Count; $j++) {
      $matrix[$i,($j+2)] = '=IMDIV(' + $numerators[$j] + ",COMPLEX(A$r,B$r))"
    }
  }
  $range = $sheet.Range("A1:H$n")
  $range.Formula = $matrix
  $excel.CalculateFull()
  $expected = 1.9984014443252818e-15,9.947598300641403e-14,1.0231815394945443e-12
  for ($i = 0; $i -lt 3; $i++) {
    if ($sheet.Cells.Item($i+1,11).Value2 -ne $expected[$i]) { throw "Unexpected complex difference $i" }
  }
  $test = foreach ($i in 1..26) { $sheet.Cells.Item($i,10).Value2 }
  [Console]::WriteLine((ConvertTo-Json -InputObject $test -Compress))
  $cells = $range.Value2
  $lines = New-Object Text.StringBuilder
  for ($row = 1; $row -le $n; $row++) {
    $line = foreach ($col in 1..8) {
      $value = $cells[$row,$col]
      if ($value -is [double]) { $value.ToString('G17', [CultureInfo]::InvariantCulture) } else { $value }
    }
    [void]$lines.AppendLine(($line -join '|'))
  }
  [Console]::Write($lines.ToString())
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
