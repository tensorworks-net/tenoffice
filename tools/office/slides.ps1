# Only pipe the output of slides.ts into this test. It uses a new temporary folder for the generated cases.
# From WSL, in the repository, run
#   ./dev light env NOVA_KEYSTORE=0 DBUS_SESSION_BUS_ADDRESS=unix:path=/dev/null node tools/office/slides.ts | powershell.exe -NoProfile -NonInteractive -Command "$(cat tools/office/slides.ps1)"
$ErrorActionPreference = 'Stop'
function Test-PowerPointDeck($deck, $case) {
  if ($deck.Slides.Count -ne $case.slides) { throw 'Unexpected slide count' }
  if ($case.name -like 'scatter-*') {
    $shape = $deck.Slides.Item(1).Shapes.Item(1)
    if (!$shape.HasChart) { throw 'Missing scatter chart' }
    $chart = $shape.Chart
    if ($chart.ChartType -ne 74 -or $chart.Axes().Count -ne 2 -or $chart.SeriesCollection(1).Points().Count -ne 4) {
      throw 'Incorrect XY chart type, axes or points'
    }
  }
  if ($case.name -like 'bounds-*' -and $deck.Slides.Item(1).Shapes.Count -ne 10) { throw 'Missing shape or group' }
  if ($case.name -like 'nested-*') {
    $range = $deck.Slides.Item(1).Shapes.Item(1).GroupItems.Item(3).TextFrame.TextRange
    [single]$x1=[single]$x2=[single]$x3=[single]$x4=[single]$y1=[single]$y2=[single]$y3=[single]$y4=0
    $range.RotatedBounds([ref]$x1,[ref]$y1,[ref]$x2,[ref]$y2,[ref]$x3,[ref]$y3,[ref]$x4,[ref]$y4)
    if ([Math]::Abs($x1 - 407.2) -gt 0.3 -or [Math]::Abs($y1 - 233.7) -gt 0.3) { throw "Nested text moved to $x1, $y1" }
  }
  if ($case.name -eq 'embedded-sheet') {
    # Check msoEmbeddedOLEObject without activating the workbook.
    $shapes = $deck.Slides.Item(1).Shapes
    if ($shapes.Count -ne 1 -or $shapes.Item(1).Type -ne 7) { throw 'Lost embedded worksheet' }
  }
  if ($case.name -like 'cuts-*') {
    $effects = foreach ($slide in $deck.Slides) { $slide.SlideShowTransition.EntryEffect }
    $speeds = foreach ($slide in $deck.Slides) { $slide.SlideShowTransition.Speed }
    if (($effects -join ',') -ne '257,258,0' -or ($speeds -join ',') -ne '3,1,2') { throw "Wrong transitions ($effects, $speeds)" }
    if ($deck.Slides.Item(3).SlideShowTransition.AdvanceTime -ne 2.5) { throw 'Wrong slide advance time' }
  }
  if ($case.name -eq 'connectors') {
    foreach ($slide in $deck.Slides) {
      $joint = $slide.Shapes.Item(3).ConnectorFormat
      if ($joint.Type -ne $slide.SlideIndex) { throw 'Wrong connector type' }
      if ($joint.BeginConnectedShape.Name -ne 'Box 2' -or $joint.BeginConnectionSite -ne 4) { throw 'Wrong start site' }
      if ($joint.EndConnectedShape.Name -ne 'Box 3' -or $joint.EndConnectionSite -ne 2) { throw 'Wrong end site' }
    }
  }
  if ($case.name -eq 'hanging-ppt') {
    foreach ($slide in $deck.Slides) {
      $shape = $slide.Shapes.Item(1)
      $range = $shape.TextFrame.TextRange
      $margin = if ($slide.SlideIndex -eq 1) { 27 } else { 0 }
      if ([Math]::Abs($range.Characters(1,1).BoundLeft - $shape.Left - 42.5) -gt 0.1) { throw 'Lost hanging indent' }
      if ([Math]::Abs($range.Lines(2,1).BoundLeft - $shape.Left - $margin) -gt 0.1) { throw 'Moved wrapped line' }
    }
  }
  if ($case.name -eq 'table-background') {
    Add-Type -AssemblyName System.Drawing
    $image = Join-Path $dir.FullName 'background.bmp'
    $deck.Slides.Item(1).Export($image, 'BMP', 960, 540)
    $bitmap = [System.Drawing.Bitmap]::FromFile($image)
    try {
      $colors = foreach ($y in 130,190) { foreach ($x in 150,250) { $bitmap.GetPixel($x, $y).Name } }
      if (($colors -join ',') -ne 'ff0070c0,ff0070c0,ff0070c0,ffff0000') { throw 'Incorrect table background' }
    } finally { $bitmap.Dispose() }
  }
  if ($case.name -eq 'merged-borders') {
    Add-Type -AssemblyName System.Drawing
    $image = Join-Path $dir.FullName 'borders.bmp'
    $deck.Slides.Item(1).Export($image, 'BMP', 960, 540)
    $bitmap = [System.Drawing.Bitmap]::FromFile($image)
    try {
      $horizontal = foreach ($x in 150,250,350) { $bitmap.GetPixel($x, 160).Name }
      $vertical = foreach ($y in 130,190,250) { $bitmap.GetPixel(600, $y).Name }
      $expected = 'ffff0000,ff0000ff,ffffffff'
      if (($horizontal -join ',') -ne $expected -or ($vertical -join ',') -ne $expected) { throw 'Incorrect borders on a merged edge' }
    } finally { $bitmap.Dispose() }
  }
  if ($case.name -eq 'picture-clips') {
    Add-Type -AssemblyName System.Drawing
    foreach ($slide in $deck.Slides) {
      $shape = $slide.Shapes.Item(1)
      if ($shape.Type -ne 14) { throw 'Lost picture placeholder' }
      if ($slide.SlideIndex -eq 2 -and $shape.TextFrame.TextRange.Text -ne 'A caption') { throw 'Lost picture caption' }
      $image = Join-Path $dir.FullName 'clip.bmp'
      $slide.Export($image, 'BMP', 960, 540)
      $bitmap = [System.Drawing.Bitmap]::FromFile($image)
      try {
        if ($bitmap.GetPixel(60, 200).Name -ne 'ffdd0000') { throw 'Missing red picture area' }
        if ($bitmap.GetPixel(220, 200).Name -ne 'ffffffff') { throw 'The picture covered the cutout' }
      } finally { $bitmap.Dispose() }
    }
  }
  if ($case.name -eq 'fields') {
    $text = $deck.Slides.Item(1).Shapes.Item(1).TextFrame.TextRange.Text
    if ($text -ne 'Overview/2/Editor/Deck.odp') { throw "Wrong field values ($text)" }
  }
  if ($case.name -like 'diagram-*') {
    $shape = $deck.Slides.Item(1).Shapes.Item(1)
    if (!$shape.HasSmartArt) { throw 'Lost editable diagram' }
    $nodes = $shape.SmartArt.AllNodes
    $texts = foreach ($node in $nodes) { $node.TextFrame2.TextRange.Text.Normalize([Text.NormalizationForm]::FormKC) }
    $middle = if ($case.name -eq 'diagram-formula') { 'Area x=5' } else { 'East' }
    if (($texts -join '/') -ne "Top/$middle/West") { throw "Wrong diagram labels ($texts)" }
  }
  if ($case.name -like 'links-*') {
    $shapes = $deck.Slides.Item(2).Shapes
    $target = $deck.Slides.Item(1).SlideID
    foreach ($item in $shapes.Item(1),$shapes.Item(2).TextFrame.TextRange) {
      $address = $item.ActionSettings.Item(1).Hyperlink.SubAddress
      if (!$address -or $address.Split(',')[0] -ne "$target") { throw "Wrong slide link ($address)" }
    }
  }
}

if (Get-Process POWERPNT -ErrorAction SilentlyContinue) { throw 'PowerPoint is in use' }
$dir = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([IO.Path]::GetRandomFileName()))
$app = $null
$count = 0
$failures = 0
try {
  $app = New-Object -ComObject PowerPoint.Application
  $app.AutomationSecurity = 3
  $app.DisplayAlerts = 1
  "PowerPoint {0} build {1}" -f $app.Version,$app.Build
  while ($null -ne ($line = [Console]::ReadLine())) {
    if ($app.Presentations.Count) { throw 'PowerPoint is in use' }
    $case = ConvertFrom-Json -InputObject $line
    if ($case.format -notin 'ppt','pptx') { throw 'Unexpected presentation type' }
    $count++
    $path = Join-Path $dir.FullName "$count.$($case.format)"
    $copy = Join-Path $dir.FullName "saved-$count.pptx"
    [IO.File]::WriteAllBytes($path, [Convert]::FromBase64String($case.data))
    $deck = $null
    try {
      $deck = $app.Presentations.Open($path, -1, 0, 0)
      Test-PowerPointDeck $deck $case
      $deck.SaveCopyAs($copy, 24)
      $deck.Close()
      $deck = $null
      $deck = $app.Presentations.Open($copy, -1, 0, 0)
      Test-PowerPointDeck $deck $case
    } catch {
      $failures++
      "{0} failed. {1}" -f $case.name,$_.Exception.Message
    } finally {
      if ($deck) { $deck.Close() }
    }
  }
  "$count generated decks tested, $failures failures"
  if (!$count -or $failures) { throw 'PowerPoint checks did not pass' }
} finally {
  if ($app) {
    if ($app.Presentations.Count -eq 0) { $app.Quit() }
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($app)
  }
  Remove-Item -LiteralPath $dir.FullName -Recurse -Force
}
