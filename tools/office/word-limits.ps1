# Check DOCX limits on Word for Windows. Every input is built here from plain XML.
$ErrorActionPreference = 'Stop'
if (Get-Process WINWORD -ErrorAction SilentlyContinue) { throw 'Word is in use' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.IO.Compression
$main = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
$rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
$rels = 'http://schemas.openxmlformats.org/package/2006/relationships'
$mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml'

function Write-LimitPart($package, $name, $value) {
  $stream = [IO.StreamWriter]::new($package.CreateEntry($name).Open(), [Text.UTF8Encoding]::new($false))
  try { $stream.Write([string]$value) } finally { $stream.Dispose() }
}

function Read-LimitPart($file, $name) {
  $zip = [IO.Compression.ZipFile]::OpenRead($file)
  try {
    $reader = [IO.StreamReader]::new($zip.GetEntry($name).Open())
    try { $reader.ReadToEnd() } finally { $reader.Dispose() }
  } finally { $zip.Dispose() }
}

function New-LimitPackage($file, $body, $styles, $settings) {
  $zip = [IO.Compression.ZipFile]::Open($file, [IO.Compression.ZipArchiveMode]::Create)
  try {
    Write-LimitPart $zip '[Content_Types].xml' (
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Override PartName="/word/styles.xml" ContentType="' + $mime + '.styles+xml"/>' +
      '<Override PartName="/word/settings.xml" ContentType="' + $mime + '.settings+xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="' + $mime + '.document.main+xml"/></Types>')
    Write-LimitPart $zip '_rels/.rels' ('<Relationships xmlns="' + $rels + '"><Relationship Id="rId1" Type="' +
      $rel + '/officeDocument" Target="word/document.xml"/></Relationships>')
    Write-LimitPart $zip 'word/_rels/document.xml.rels' ('<Relationships xmlns="' + $rels + '"><Relationship Id="rId1" Type="' +
      $rel + '/styles" Target="styles.xml"/><Relationship Id="rId2" Type="' + $rel + '/settings" Target="settings.xml"/></Relationships>')
    Write-LimitPart $zip 'word/styles.xml' ('<w:styles xmlns:w="' + $main + '">' + $styles + '</w:styles>')
    Write-LimitPart $zip 'word/settings.xml' ('<w:settings xmlns:w="' + $main + '">' + $settings + '</w:settings>')
    Write-LimitPart $zip 'word/document.xml' ('<w:document xmlns:w="' + $main +
      '" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><w:body>' + $body +
      '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:body></w:document>')
  } finally { $zip.Dispose() }
}

function Save-LimitPackage($label, $body, $styles = '', $settings = '') {
  [string]$file = Join-Path $folder "$label.docx"
  [string]$saved = Join-Path $folder "$label-out.docx"
  New-LimitPackage $file $body $styles $settings
  $doc = $word.Documents.Open($file, $false, $true, $false, 'none', 'none', $false, '', '', 0,
    [Type]::Missing, $false, $false, [Type]::Missing, $true)
  try { $null = $doc.SaveAs2([string]$saved, 16, $false, [Type]::Missing, $false) }
  finally { $doc.Close($false) }
  $saved
}

function New-LimitControl($properties) {
  '<w:sdt><w:sdtPr>' + $properties + '</w:sdtPr><w:sdtContent><w:r><w:t>Text</w:t></w:r></w:sdtContent></w:sdt>'
}

function New-LimitCell($width) {
  '<w:tc><w:tcPr><w:tcW w:w="' + (30 * $width) + '" w:type="dxa"/><w:gridSpan w:val="' + $width +
    '"/></w:tcPr><w:p><w:r><w:t>Cell</w:t></w:r></w:p></w:tc>'
}

$folder = Join-Path ([IO.Path]::GetTempPath()) ('WordLimits-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $folder
$word = $null
try {
  $word = New-Object -ComObject Word.Application
  $word.AutomationSecurity = 3
  $word.Visible = $false
  $word.DisplayAlerts = 0
  "Word $($word.Version) build $($word.Build)"

  $body = '<w:p>' + (New-LimitControl '<w:id w:val="1"/><w:tabIndex w:val="-1"/>') +
    (New-LimitControl '<w:id w:val="1"/><w:placeholder/>') + (New-LimitControl '<w:id w:val="2"/>') +
    (New-LimitControl ('<w:docPartObj><w:docPartGallery w:val="Page Numbers (Bottom of Page)"/><w:docPartUnique w:val=""/>' +
    '<w:docPartGallery w:val="Page Numbers (Top of Page)"/><w:docPartUnique w:val=""/></w:docPartObj>')) + '</w:p>'
  $xml = Read-LimitPart (Save-LimitPackage 'controls' $body) 'word/document.xml'
  $ids = [regex]::Matches($xml, '<w:id w:val="(-?\d+)"') | ForEach-Object { $_.Groups[1].Value }
  if (($ids | Sort-Object -Unique).Count -ne 4 -or $ids[0] -ne '1' -or $ids[2] -ne '2' -or
      $xml -match 'w:placeholder|w:tabIndex|Bottom of Page' -or $xml -notmatch 'Top of Page\)"/><w:docPartUnique/>') {
    throw 'Unexpected content control properties'
  }
  'Control IDs, tab order, placeholders and gallery agree'

  $inner = New-LimitControl '<w:id w:val="7"/>'
  $body = '<w:p><w:sdt><w:sdtPr><w:id w:val="7"/></w:sdtPr><w:sdtContent>' + $inner +
    '</w:sdtContent></w:sdt>' + $inner + '</w:p>'
  $xml = Read-LimitPart (Save-LimitPackage 'nested' $body) 'word/document.xml'
  $ids = [regex]::Matches($xml, '<w:id w:val="(-?\d+)"') | ForEach-Object { $_.Groups[1].Value }
  if (($ids | Sort-Object -Unique).Count -ne 3 -or $ids[1] -ne '7') { throw 'Unexpected nested control ownership' }
  'The first control to close keeps its ID'

  $body = '<w:p>'
  foreach ($color in 'red','#ff00ff','FF000G','a','12345678','13FF00') {
    $body += '<m:oMath><m:r><w:rPr><w:color w:val="' + $color + '"/></w:rPr><m:t>x</m:t></m:r></m:oMath>'
  }
  $xml = Read-LimitPart (Save-LimitPackage 'colors' ($body + '</w:p>')) 'word/document.xml'
  $kept = [regex]::Matches($xml, '<w:color w:val="([^"]+)"') | ForEach-Object { $_.Groups[1].Value }
  if (($kept -join ',') -ne 'FF0000,FF00FF,13FF00') { throw "Unexpected math colors: $kept" }
  'Named and hexadecimal equation colors retained'

  # An isolated query. No linked data source, connection or merge operation.
  $query = '<w:query w:val="SELECT * FROM Sheet1"/>'
  $settings = '<w:mailMerge>' + $query + '</w:mailMerge>'
  $xml = Read-LimitPart (Save-LimitPackage 'merge' '<w:p/>' '' $settings) 'word/settings.xml'
  if (-not $xml.Contains('<w:mainDocumentType w:val="formLetters"/><w:dataType w:val="textFile"/>' + $query)) {
    throw 'Unexpected mail merge defaults'
  }
  'Word supplies the missing mail merge types'

  $body = '<w:tbl><w:tblPr><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>' +
    ('<w:gridCol w:w="30"/>' * 100) + '</w:tblGrid><w:tr>' + (New-LimitCell 100) + '</w:tr>'
  foreach ($i in 1..99) { $body += '<w:tr>' + (New-LimitCell $i) + (New-LimitCell (100 - $i)) + '</w:tr>' }
  $xml = Read-LimitPart (Save-LimitPackage 'table' ($body + '</w:tbl><w:p/>')) 'word/document.xml'
  if ($xml -notmatch '<w:gridSpan w:val="100"/>' -or [regex]::Matches($xml, '<w:tr[ >]').Count -ne 100) {
    throw 'Word changed the 100-column grid'
  }
  'A cell can span all 100 grid columns'

  # The first column defaults to the page's writable width. Word writes -1
  # for a later missing width, which the unsigned schema type cannot express.
  foreach ($first in $true,$false) {
    foreach ($width in '', '0', '3420') {
      $attr = if ($width.Length) { ' w:w="' + $width + '"' } else { '' }
      $left = if ($first) { $attr } else { ' w:w="4320"' }
      $right = if ($first) { ' w:w="4320"' } else { $attr }
      $body = '<w:p><w:pPr><w:sectPr><w:pgSz w:w="12240" w:h="15840"/>' +
        '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>' +
        '<w:cols w:equalWidth="0" w:num="2"><w:col' + $left + ' w:space="720"/><w:col' + $right +
        '/></w:cols></w:sectPr></w:pPr><w:r><w:t>Test</w:t></w:r></w:p>'
      $xml = Read-LimitPart (Save-LimitPackage "columns-$first-$width" $body) 'word/document.xml'
      $columns = [regex]::Matches($xml, '<w:col w:w="(-?\d+)"')
      $at = if ($first) { 0 } else { 1 }
      $want = if ($width.Length) { $width } elseif ($first) { '9360' } else { '-1' }
      if ($columns.Count -ne 2 -or $columns[$at].Groups[1].Value -ne $want) { throw "Column $at expected width $want" }
    }
  }
  'Omitted column widths, zero and explicit positive widths distinguished'

  $body = '<w:p>'
  foreach ($i in -32768,-4400,5016,32767) {
    $body += '<w:r><w:rPr><w:position w:val="' + $i + '"/></w:rPr><w:t>Sample</w:t></w:r>'
  }
  $xml = Read-LimitPart (Save-LimitPackage 'positions' ($body + '</w:p>')) 'word/document.xml'
  foreach ($i in -32768,-4400,5016,32767) {
    if (-not $xml.Contains('<w:position w:val="' + $i + '"/>')) { throw "Word changed the baseline at $i" }
  }
  'Signed 16-bit baseline positions retained'

  $styles = -join (1..4079 | ForEach-Object {
    '<w:style w:type="paragraph" w:customStyle="1" w:styleId="Style' + $_ +
      '"><w:name w:val="TestStyle' + $_ + '"/><w:rPr><w:b/></w:rPr></w:style>'
  })
  $body = '<w:p><w:pPr><w:pStyle w:val="Style1"/></w:pPr><w:r><w:t>Example</w:t></w:r></w:p>'
  $xml = Read-LimitPart (Save-LimitPackage 'styles' $body $styles) 'word/styles.xml'
  $kept = [regex]::Matches($xml, '<w:name w:val="TestStyle\d+"').Count
  if ($kept -ne 4072) { throw "Word kept $kept custom styles" }
  'Word opened 4079 style definitions and saved 4072 custom styles'
} finally {
  try {
    if ($word) {
      $word.Quit([ref]0)
      [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($word)
    }
  } finally { Remove-Item -LiteralPath $folder -Recurse -Force }
}
