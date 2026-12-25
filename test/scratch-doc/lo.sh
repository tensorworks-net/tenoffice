# LibreOffice's text of the original and of ours, side by side: lo.sh <directory with written .doc files> [how many]
cd ~/tenoffice/tmp/doc; export FONTCONFIG_FILE=$HOME/tenoffice/fonts.conf TMPDIR=$PWD/tmp; rm -rf pdf-ours pdf-theirs; mkdir -p pdf-ours pdf-theirs tmp
files=$(ls $1/*.doc | head -${2:-20}); originals=$(for f in $files; do echo in/$(basename $f); done)
for pair in "pdf-ours:$files" "pdf-theirs:$originals"; do
  nice timeout -k 5 ${3:-150} /opt/libreoffice26.8/program/soffice -env:UserInstallation=file://$PWD/profile-check --headless --norestore --convert-to pdf --outdir ${pair%%:*} ${pair#*:} > /dev/null 2>&1
done
for f in $files; do b=$(basename $f .doc)
  [ -s pdf-ours/$b.pdf ] || { echo "$b NOT OPENED (original: $([ -s pdf-theirs/$b.pdf ] && echo opened || echo not either))"; continue; }
  mutool draw -q -F txt pdf-ours/$b.pdf > tmp/a.txt 2>/dev/null; mutool draw -q -F txt pdf-theirs/$b.pdf > tmp/b.txt 2>/dev/null
  pages() { mutool info $1 2>/dev/null | grep -m1 Pages: | tr -dc 0-9; }
  echo "$b pages $(pages pdf-ours/$b.pdf)/$(pages pdf-theirs/$b.pdf) $(cmp -s tmp/a.txt tmp/b.txt && echo same text || echo "TEXT DIFFERS in $(diff tmp/a.txt tmp/b.txt | grep -c '^[<>]') of $(wc -l < tmp/b.txt) lines")"
done
