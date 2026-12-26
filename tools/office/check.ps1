# Opens documents in Word, Excel and PowerPoint, unseen, and says what these make of them: whether they open, whether they had to be
# mended, what is in them, and as a PDF or pictures how they look. Nothing is saved back, macros are off, links are not followed.
# With -Record it also says every text, value and place, and saves each document in its own format to <To>\saved: what record.ts makes
# the files in test/office of, which stand in for Office where there is none.
# With -As xlsx it saves each as that instead, so that kept.ts can say what Excel has found in a file of any kind. With -Via xls it first
# turns each into that kind by itself, and then opens what came of it: what is lost on this way the kind of file cannot hold.
#
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File check.ps1 -App word -From <directory> -To <directory> [-Match 'edited-*,single-*'] [-Look or -Pdf] [-Record] [-As xlsx] [-Via xls]
#
# One line of JSON for each document goes to <To>\<App>.jsonl at once, so that nothing is lost if a program has to be ended.
param([Parameter(Mandatory)][ValidateSet('word', 'excel', 'powerpoint')][string]$App, [Parameter(Mandatory)][string]$From, [Parameter(Mandatory)][string]$To, [string]$Match = '*', [switch]$Look, [switch]$Pdf, [switch]$Record, [string]$As, [string]$Via, [int]$Width = 960)
$ErrorActionPreference = 'Stop'
$kinds = @{ word = 'docx', 'doc', 'rtf', 'odt'; excel = 'xlsx', 'xlsb', 'xls', 'ods'; powerpoint = 'pptx', 'ppt', 'odp' }[$App]
$process = @{ word = 'winword'; excel = 'excel'; powerpoint = 'powerpnt' }[$App]
New-Item -ItemType Directory -Force $To | Out-Null
$out = Join-Path $To "$App.jsonl"
# Somebody who works in the program is not to be disturbed: PowerPoint would even be the same one.
if (Get-Process $process -ErrorAction SilentlyContinue) { throw "$process is in use" }
$done = @{}; if (Test-Path $out) { Get-Content $out | ForEach-Object { $done[($_ | ConvertFrom-Json).name] = $true } }
function Test-Match([string]$name) { [bool]($Match.Split(',') | Where-Object { $name -like $_ }) } # several, with commas
$files = Get-ChildItem $From -File | Where-Object { (Test-Match $_.Name) -and $kinds -contains $_.Extension.TrimStart('.') -and -not $done[$_.Name] } | Sort-Object { $kinds.IndexOf($_.Extension.TrimStart('.')) }, Name
$no = 0; $yes = -1
$saved = Join-Path $To 'saved'; if ($Record -or $As) { New-Item -ItemType Directory -Force $saved | Out-Null }
$format = @{ docx = 12; doc = 0; rtf = 6; odt = 23; xlsx = 51; xlsb = 50; xls = 56; ods = 60; pptx = 24; ppt = 1; odp = 35 }
$failures = @{ -2146826288 = '#NULL!'; -2146826281 = '#DIV/0!'; -2146826273 = '#VALUE!'; -2146826265 = '#REF!'; -2146826259 = '#NAME?'; -2146826252 = '#NUM!'; -2146826246 = '#N/A' }
function Get-Values($sheet) {                           # by rows, from A1; not of sheets with a lot of data
  $used = $sheet.UsedRange; $bottom = $used.Row + $used.Rows.Count - 1; $right = $used.Column + $used.Columns.Count - 1
  if ($bottom * $right -gt 4000 -or $bottom * $right -lt 2) { return $null }
  $all = $sheet.Range($sheet.Cells.Item(1, 1), $sheet.Cells.Item($bottom, $right)).Value2; $rows = New-Object System.Collections.ArrayList
  for ($r = 1; $r -le $bottom; $r++) { $row = New-Object System.Collections.ArrayList; for ($c = 1; $c -le $right; $c++) { $value = $all[$r, $c]; if ($value -is [int]) { $value = $failures[$value] }; [void]$row.Add($value) }; [void]$rows.Add($row) }
  , $rows
}
function Start-Office {
  $program = New-Object -ComObject @{ word = 'Word.Application'; excel = 'Excel.Application'; powerpoint = 'PowerPoint.Application' }[$App]
  $program.AutomationSecurity = 3                       # no macros
  if ($App -eq 'word') { $program.Visible = $false; $program.DisplayAlerts = 0; $program.Options.UpdateLinksAtOpen = $false; $program.Options.SaveNormalPrompt = $false }
  if ($App -eq 'excel') { $program.Visible = $false; $program.DisplayAlerts = $false; $program.AskToUpdateLinks = $false; $program.EnableEvents = $false }
  if ($App -eq 'powerpoint') { $program.DisplayAlerts = 1 }
  $script:id = Get-Process $process | Select-Object -First 1 -ExpandProperty Id
  Set-Content (Join-Path $To "$App.pid") $script:id
  $program
}
# Excel leaves a note of what it has mended.
function Get-Repairs { @(Get-ChildItem $env:TEMP -Filter 'error*.xml' -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -ge $script:began } | ForEach-Object { $text = Get-Content $_.FullName -Raw -Encoding UTF8; Remove-Item $_.FullName; ($text -replace '<[^>]+>', ' ' -replace '\s+', ' ').Trim() }) }
$program = Start-Office
try {
  foreach ($file in $files) {
    $script:began = Get-Date; $about = [ordered]@{ name = $file.Name; opened = $false }; $document = $null
    if ($Record) { $about.hash = (Get-FileHash $file.FullName -Algorithm SHA256).Hash.ToLower() }
    Set-Content (Join-Path $To "$App.now") $file.Name
    try {
      $target = Join-Path $To $file.Name
      switch ($App) {
        'word' {
          $document = $program.Documents.Open($file.FullName, $false, $true, $false, 'none', 'none', $false, '', '', 0, [Type]::Missing, $false, $false, [Type]::Missing, $true)
          $about.opened = $true; $about.pages = $document.ComputeStatistics(2); $about.words = $document.ComputeStatistics(0); $about.tables = $document.Tables.Count; $about.changes = $document.Revisions.Count
          $about.shapes = $document.Shapes.Count; $about.inline = $document.InlineShapes.Count; $about.fields = $document.Fields.Count; $about.mode = $document.CompatibilityMode
          if ($Look -or $Pdf) { $document.ExportAsFixedFormat("$target.pdf", 17) }
          # The path has to be a string of its own: with what Join-Path gives Word waits for ever.
          if ($Record) { $about.text = $document.Content.Text; $document.SaveAs2("$saved\$($file.Name)", $format[$file.Extension.TrimStart('.')], $false, [Type]::Missing, $false) }
          $document.Close(0)
        }
        'excel' {
          $from = $file.FullName
          if ($Via) {
            $document = $program.Workbooks.Open($from, 0, $true, [Type]::Missing, 'none', 'none', $true); $from = "$target.$Via"
            $document.CheckCompatibility = $false; $document.SaveAs($from, $format[$Via]); $document.Close($false); $document = $null
          }
          $document = $program.Workbooks.Open($from, 0, $true, [Type]::Missing, 'none', 'none', $true)
          $about.opened = $true; $about.caption = $program.ActiveWindow.Caption; $about.sheets = $document.Sheets.Count; $about.charts = 0; $about.pivots = 0; $about.slicers = $document.SlicerCaches.Count
          foreach ($what in 'conditions', 'tables', 'links', 'comments', 'shapes', 'sparklines', 'checked') { $about[$what] = 0 }; $about.names = $document.Names.Count
          # All values of a sheet at once: asked one by one, a cell takes a hundredth of a second.
          $before = @{}; $wrong = New-Object System.Collections.Generic.List[string]; $about.formulas = 0; $about.different = 0
          foreach ($sheet in $document.Worksheets) {
            $about.charts += $sheet.ChartObjects().Count; $about.pivots += $sheet.PivotTables().Count
            $about.conditions += $sheet.Cells.FormatConditions.Count; $about.tables += $sheet.ListObjects.Count; $about.links += $sheet.Hyperlinks.Count; $about.comments += $sheet.Comments.Count
            $about.shapes += $sheet.Shapes.Count; $about.sparklines += $sheet.Cells.SparklineGroups.Count; try { $about.checked += $sheet.Cells.SpecialCells(-4174).CountLarge } catch { }
            try { $about.formulas += $sheet.UsedRange.SpecialCells(-4123).CountLarge } catch { continue }
            if ($sheet.UsedRange.CountLarge -gt 1 -and $sheet.UsedRange.CountLarge -le 100000) { $before[$sheet.Name] = $sheet.UsedRange.Value2 }
          }
          # As it is, before anything is calculated or refreshed.
          if ($As) { $document.CheckCompatibility = $false; $document.SaveAs((Join-Path $saved "$($file.Name).$As"), $format[$As]) }
          $program.CalculateFull()
          if ($Record) { $about.values = [ordered]@{}; foreach ($sheet in $document.Worksheets) { $about.values[$sheet.Name] = Get-Values $sheet } }
          foreach ($sheet in $document.Worksheets) {
            $old = $before[$sheet.Name]; if ($null -ne $old) {
              $used = $sheet.UsedRange; $new = $used.Value2
              for ($r = 1; $r -le $old.GetLength(0); $r++) { for ($c = 1; $c -le $old.GetLength(1); $c++) {
                $a = $old[$r, $c]; $b = $new[$r, $c]
                if ($a -is [double] -and $b -is [double]) { if ([math]::Abs($a - $b) -le 1e-9 * [math]::Max(1.0, [math]::Abs($a))) { continue } } elseif ("$a" -ceq "$b") { continue }
                $about.different++; if ($wrong.Count -lt 8) { $cell = $used.Cells.Item($r, $c); $wrong.Add("$($sheet.Name)!$($cell.Address($false, $false)) $($cell.Formula): $a -> $b") }
              } }
            }
            foreach ($pivot in $sheet.PivotTables()) { try { [void]$pivot.RefreshTable(); $about.refreshed = 1 + $about.refreshed } catch { $wrong.Add("pivot $($pivot.Name): $($_.Exception.Message)") } }
          }
          $about.examples = @($wrong)
          if ($Record) { $document.SaveAs((Join-Path $saved $file.Name), $format[$file.Extension.TrimStart('.')]) }
          if ($Look -or $Pdf) { try { $document.ExportAsFixedFormat(0, "$target.pdf") } catch { $about.look = $_.Exception.Message } }
          $document.Close($false)
        }
        'powerpoint' {
          $document = $program.Presentations.Open($file.FullName, $yes, $no, $no)
          $about.opened = $true; $about.slides = $document.Slides.Count; $about.shapes = 0; $about.animations = 0; $about.passages = @(); $about.smartart = 0; $about.charts = 0
          foreach ($slide in $document.Slides) {
            $about.shapes += $slide.Shapes.Count; $about.animations += $slide.TimeLine.MainSequence.Count; $about.passages += $slide.SlideShowTransition.EntryEffect
            foreach ($shape in $slide.Shapes) { if ($shape.HasSmartArt) { $about.smartart++ }; if ($shape.HasChart) { $about.charts++ } }
            if ($Look) { $slide.Export("$target-$($slide.SlideIndex).png", 'PNG', $Width, [int]($Width * $document.PageSetup.SlideHeight / $document.PageSetup.SlideWidth)) }
          }
          $about.passages = @($about.passages | Select-Object -Unique)
          if ($Pdf) { $document.SaveAs("$target.pdf", 32) }
          if ($Record) {
            $about.places = @(foreach ($slide in $document.Slides) { , @(foreach ($shape in $slide.Shapes) {
              $text = if ($shape.HasTextFrame) { $shape.TextFrame2.TextRange.Text } else { '' }
              [ordered]@{ name = $shape.Name; at = @(($shape.Left, $shape.Top, $shape.Width, $shape.Height) | ForEach-Object { [math]::Round($_, 1) }); text = $text }
            }) })
            $document.SaveCopyAs((Join-Path $saved $file.Name), $format[$file.Extension.TrimStart('.')])
          }
          $document.Close()
        }
      }
    } catch {
      $about.error = $_.Exception.Message
      try { if ($document) { if ($App -eq 'powerpoint') { $document.Close() } else { $document.Close($false) } } } catch { }
      # A program that has crashed is started again for the next document.
      Start-Sleep -Milliseconds 500
      if (-not (Get-Process -Id $script:id -ErrorAction SilentlyContinue)) {
        $about.crashed = $true
        if (Get-Process $process -ErrorAction SilentlyContinue) { throw "$process is in use" }
        $program = Start-Office
      }
    }
    $repairs = Get-Repairs; if ($repairs.Count) { $about.repairs = $repairs }
    $about.seconds = [math]::Round(((Get-Date) - $script:began).TotalSeconds, 1)
    Add-Content $out ($about | ConvertTo-Json -Compress -Depth 8) -Encoding UTF8
    $document = $null
  }
} finally {
  try { $program.Quit() } catch { }
  [void][Runtime.InteropServices.Marshal]::ReleaseComObject($program); [GC]::Collect(); [GC]::WaitForPendingFinalizers()
  Remove-Item (Join-Path $To "$App.now"), (Join-Path $To "$App.pid") -ErrorAction SilentlyContinue
}
