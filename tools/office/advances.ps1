# Read only the generated presentation from advances.ts. Each point at 256 pt is eight 2048ths of an em.
$ErrorActionPreference = 'Stop'
if (Get-Process POWERPNT -ErrorAction SilentlyContinue) { throw 'PowerPoint is in use' }
$bytes = [Convert]::FromBase64String([Console]::ReadLine())
$dir = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([IO.Path]::GetRandomFileName()))
$path = Join-Path $dir.FullName 'advances.pptx'
$app = $null
$deck = $null
try {
  [IO.File]::WriteAllBytes($path, $bytes)
  $app = New-Object -ComObject PowerPoint.Application
  if ($app.Presentations.Count) { throw 'PowerPoint is in use' }
  $app.AutomationSecurity = 3
  $app.DisplayAlerts = 1
  $deck = $app.Presentations.Open($path, -1, 0, 0)
  $values = foreach ($slide in $deck.Slides) {
    foreach ($item in $slide.Shapes) {
      $text = $item.TextFrame.TextRange
      $n = $text.Length
      for ($i = 2; $i -lt $n; $i += 2) {
        [int][Math]::Round($text.Characters($i, 1).BoundWidth * 8)
      }
    }
  }
  [Console]::WriteLine(($values -join ' '))
} finally {
  if ($deck) {
    $deck.Close()
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($deck)
  }
  if ($app) {
    if (!$app.Presentations.Count) { $app.Quit() }
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($app)
  }
  Remove-Item -LiteralPath $dir.FullName -Recurse -Force
}
