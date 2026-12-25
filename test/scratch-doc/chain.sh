# chain.sh <every nth> [part of a path] [format]: writes, converts what is new, compares
cd ~/tenoffice/repo; D=~/tenoffice/tmp/doc; rm -rf $D/written $D/written-pdf; mkdir -p $D/originals
timeout 1500 node test/doc-write.corpus.ts --every ${1:-8} --out $D/written ${3:+--format $3} "$2" > $D/rt.out 2>&1
bash test/scratch-doc/look.sh
