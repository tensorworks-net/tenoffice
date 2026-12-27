# Excel checks for outline.test.ts and print.test.ts. Creates an unsaved workbook.
$ErrorActionPreference = 'Stop'
if (Get-Process Excel -ErrorAction SilentlyContinue) { throw 'Excel is in use' }
$book = $null
$excel = New-Object -ComObject Excel.Application
try {
  $excel.AutomationSecurity = 3
  $excel.Visible = $false
  $excel.DisplayAlerts = $false
  $excel.EnableEvents = $false
  $excel.AskToUpdateLinks = $false
  $excel.ScreenUpdating = $false
  $book = $excel.Workbooks.Add(-4167)
  $list = $book.Worksheets.Item(1)
  $list.Range('A1').Value2 = 'Area'
  $list.Range('B1').Value2 = 'Count'
  $list.Range('A2:A3').Value2 = 'East'
  $list.Range('A4:A5').Value2 = 'West'
  $list.Range('A6:A7').Value2 = 'Central'
  foreach ($i in 2..7) { $list.Cells.Item($i, 2).Value2 = [double]$i }
  # The grand total excludes a final subtotal, but includes hidden detail rows in its reference.
  foreach ($area in 'West','Central') {
    $null = $list.Range('A1:B7').AutoFilter(1, $area)
    $group = if ($area -eq 'West') { 'B6' } else { 'B8' }
    $detail = if ($area -eq 'West') { 'B4:B5' } else { 'B6:B7' }
    $last = if ($area -eq 'West') { 8 } else { 7 }
    foreach ($pass in 1..2) {
      $null = $list.Range('A1').CurrentRegion.Subtotal(1, -4157, [object[]]@(2), $true)
      if ($list.AutoFilter.Range.Address() -ne '$A$1:$B$9' -or
          $list.Range($group).Formula -ne "=SUBTOTAL(9,$detail)" -or
          $list.Range('B9').Formula -ne "=SUBTOTAL(9,B2:B$last)") {
        throw "Unexpected subtotals for $area on pass $pass"
      }
    }
    $null = $list.Range('A1').CurrentRegion.RemoveSubtotal()
  }
  'Filtered subtotals and replacements agree'

  # Absolute counts depend on the printer. Only the cell in the same block extends the print area.
  foreach ($row in 20,48,120) {
    $end = [int](16 * [Math]::Ceiling($row / 16))
    $counts = foreach ($other in $end,($end + 1)) {
      $sheet = $book.Worksheets.Add()
      $sheet.Range('A1').Value2 = 'Heading'
      $sheet.Range('A130').Value2 = 'End'
      $sheet.Range('A1:C1').ColumnWidth = 53
      $sheet.Range("A$row").EntireRow.Interior.Color = 65535
      $sheet.Range("C$other").Font.Italic = $true
      $sheet.PageSetup.Pages.Count
    }
    "Fill on row $row, italic cell on rows $end and $($end + 1) gives $($counts -join ' and ') pages"
    if ($counts[0] -le $counts[1]) { throw "No print boundary after row $end" }
  }
} finally {
  try { if ($book) { $book.Close($false) } } finally {
    $excel.Quit()
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($excel)
  }
}
