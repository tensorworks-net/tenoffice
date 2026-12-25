cd ~/tenoffice/repo; D=~/tenoffice/tmp/doc; mkdir -p $D/originals
for f in $D/written/*.doc; do n=$(basename $f); [ -e $D/originals/$n ] || cp -L $D/in/$n $D/originals/$n 2>/dev/null; done
timeout 3400 node test/xls.convert.ts doc pdf --directory $D/originals > $D/convert-originals.out 2>&1
timeout 2400 node test/xls.convert.ts doc pdf --directory $D/written > $D/convert.out 2>&1
timeout 900 node test/written.corpus.ts $D/written-pdf $D/originals-pdf --show 60 > $D/looks.out 2>&1
