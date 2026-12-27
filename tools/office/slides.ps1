# Only pipe the output of slides.ts into this test. It uses a new temporary folder for the generated cases.
# From WSL, in the repository, run
#   ./dev light env NOVA_KEYSTORE=0 DBUS_SESSION_BUS_ADDRESS=unix:path=/dev/null node tools/office/slides.ts | powershell.exe -NoProfile -NonInteractive -Command "$(cat tools/office/slides.ps1)"
$ErrorActionPreference = 'Stop'
function Test-PowerPointDeck($deck, $case) {
  if ($deck.Slides.Count -ne $case.slides) { throw 'Unexpected slide count' }
  if ($case.name -like 'bounds-*' -and $deck.Slides.Item(1).Shapes.Count -ne 10) { throw 'Missing shape or group' }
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
