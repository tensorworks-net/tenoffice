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
