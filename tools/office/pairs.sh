#!/usr/bin/env bash
# Puts PowerPoint's drawing of presentations beside ours, in one picture: PowerPoint left, ours right. Runs on a computer with Office (from WSL);
# our side is drawn on the server.
#
#   tools/office/pairs.sh <picture.png> <file.pptx…>      WIDTH=960 (of a slide, in pixels)  TILE=2 (pairs in a row)
#
# OFFICE_DIR is a folder that Windows sees, for the files on their way (default: the temporary folder of Windows).
set -euo pipefail
cd "$(dirname "$0")/../.."
picture=$(realpath -m "$1"); shift
width=${WIDTH:-960}; name=pairs-$(date +%s)-$$; remote=tenoffice/tmp/$name; host=${TENOFFICE_HOST:-server2}
base=${OFFICE_DIR:-$(wslpath "$(powershell.exe -NoProfile -Command '[IO.Path]::GetTempPath()' | tr -d '\r')")}/$name
mkdir -p "$base/ours" "$base/theirs"; cp "$@" "$base/ours/"; cp tools/office/check.ps1 "$base/"
(cd "$base" && powershell.exe -NoProfile -ExecutionPolicy Bypass -File check.ps1 -App powerpoint -From "$(wslpath -w "$base/ours")" -To "$(wslpath -w "$base/theirs")" -Look -Width "$width") | tr -d '\r'
ssh "$host" "mkdir -p $remote/theirs"; scp -q "$base"/ours/*.pptx "$host:$remote/"; scp -q "$base"/theirs/*.png "$host:$remote/theirs/"
./dev light bash -c "D=~/$remote; ls \$D/*.pptx | xargs -P 6 -I{} node tools/render.ts {} --out \$D/ours --dpi $((width / 10)) > /dev/null; cd \$D
  for f in *.pptx; do convert \\( theirs/\$f-1.png -resize ${width}x \\) \\( ours/\$f-1.png -resize ${width}x \\) +append pair-\$f.png; done
  montage pair-*.png -tile ${TILE:-2}x -geometry +6+6 all.png"
scp -q "$host:$remote/all.png" "$picture"; echo "$picture"
