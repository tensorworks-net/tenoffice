# Compares a sample and puts the worst pages on one sheet: compare/worst.sh <word|sheets|slides> <name> [arguments of compare]
app=$1 name=$2; shift 2; out=~/tenoffice/tmp/lead/$name; rm -rf $out; mkdir -p $out
node tools/compare/run.ts $app "$@" --jobs 3 2>&1 | tail -45
cd ~/tenoffice/compare/$app; cd "$(ls -td */ | head -1)"; i=0
for f in $(grep -oE "[0-9a-f]{64}\.png" index.html | awk '!s[$0]++' | head -14); do i=$((i+1)); convert "$f" -resize 900x420 -bordercolor "#888" -border 1 $out/m$(printf %02d $i).png; done
montage $out/m*.png -tile 2x7 -geometry +8+8 -background white $out/worst.jpg; rm $out/m*.png; echo "HOST $(hostname)"
