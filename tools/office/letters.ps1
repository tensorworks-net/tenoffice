# How wide regular letters are on Excel's screen, for src/sheets/layout/in-pixels.ts.
# AutoFit on two runs of a letter leaves the same room at their ends. Their difference gives the width of
# 15 of it, in the same scale as a digit of Calibri 11 (7 pixels). Use the Windows display at 100%.
# With -CheckWrap also check the two column widths on either side of each break.
param([switch]$CheckWrap)
$ErrorActionPreference = 'Stop'
if (Get-Process Excel -ErrorAction SilentlyContinue) { throw 'Excel is in use' }
$excel = New-Object -ComObject Excel.Application
$excel.AutomationSecurity = 3
$excel.Visible = $false
$excel.DisplayAlerts = $false
$excel.EnableEvents = $false
$excel.AskToUpdateLinks = $false
$excel.ScreenUpdating = $false
try {
  $book = $excel.Workbooks.Add(-4167)
  $sheet = $book.Worksheets.Item(1)
  $cells = $sheet.Range('A1:CQ2')
  $cells.NumberFormat = '@'
  $values = New-Object 'object[,]' 2,95
  for ($c = 0; $c -lt 95; $c++) {
    $letter = [string][char]($c + 32)
    $values[0,$c] = 'A' + $letter * 5 + 'A'
    $values[1,$c] = 'A' + $letter * 20 + 'A'
  }
  $cells.Value2 = $values
  function Measure-ExcelLetters([string]$name, [int]$points) {
    $cells.Font.Name = $name
    $cells.Font.Size = $points
    $null = $sheet.Range('A1:CQ1').Columns.AutoFit()
    $short = foreach ($c in 1..95) { $sheet.Cells.Item(1,$c).Width }
    $null = $sheet.Range('A2:CQ2').Columns.AutoFit()
    foreach ($c in 1..95) { $sheet.Cells.Item(1,$c).Width - $short[$c-1] }
  }
  $unit = (Measure-ExcelLetters 'Calibri' 11)[16] / 7
  if ($CheckWrap) {
    $probe = $sheet.Range('A4')
    $probe.NumberFormat = '@'
    $probe.WrapText = $true
    $probe.Font.Name = 'Calibri'
    if ($sheet.Range('A4').Font.Size -ne 11 -or $book.Styles.Item(1).Font.Name -ne 'Calibri') {
      throw 'Wrapping measurements need the default Calibri 11 style'
    }
  }
  foreach ($name in 'Calibri','Batang','Dotum','Gulim','MS PGothic') {
    "  '$($name.ToLowerInvariant())': ["
    foreach ($points in 8..12) {
      $digits = foreach ($width in Measure-ExcelLetters $name $points) {
        '0123456789abcdefghijklmnopqrstuvwxyz'[[int][Math]::Round($width / $unit)]
      }
      "    '$($digits -join '')',"
      if ($CheckWrap -and $name -eq 'Calibri') {
        $probe.Font.Size = $points
        $probe.Value2 = 'x'
        $null = $probe.EntireRow.AutoFit()
        $one = $probe.RowHeight
        foreach ($sample in '0','W','i','WWW iii','Book-125','abc','MMMM') {
          $counts = if ($sample -eq '0') { 5,10,20,30,40,60,80,100,130,160 } else { 5,10,20 }
          $length = 0
          foreach ($letter in $sample.ToCharArray()) { $length += '0123456789abcdefghijklmnopqrstuvwxyz'.IndexOf($digits[[int]$letter - 32]) }
          foreach ($count in $counts) {
            $probe.Value2 = $sample * $count
            $pixels = $length * $count
            $fits = $pixels + [Math]::Max(7.0, 4 + [Math]::Ceiling($pixels / 28))
            foreach ($at in ($fits - 1),$fits) {
              $probe.ColumnWidth = ($at - 5) / 7
              $null = $probe.EntireRow.AutoFit()
              if (($probe.RowHeight -eq $one) -ne ($at -eq $fits)) {
                throw "Unexpected wrap at $at px for $sample repeated $count times in Calibri $points"
              }
            }
          }
        }
      }
    }
    '  ],'
  }
} finally {
  if ($book) { $book.Close($false) }
  $excel.Quit()
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($excel)
}
