#!/bin/sh
# LibreOffice as everything here calls it (`soffice`): with only the fonts of the lab, unless FONTCONFIG_FILE says
# otherwise, and without a network, for the documents of the corpus are strangers' and may link to anything.
lab=$HOME/tenoffice
[ -d "$lab" ] || lab=$(dirname "$(dirname "$(dirname "$(readlink -f "$0")")")") # whoever calls this may have set another HOME
[ -n "$FONTCONFIG_FILE" ] || [ ! -f "$lab/fonts.conf" ] || export FONTCONFIG_FILE="$lab/fonts.conf"
for office in "$lab/opt/libreoffice26.8" /opt/libreoffice26.8; do [ -x "$office/program/soffice" ] && break; done
# Whoever is without a network already cannot shut it off once more.
if tail -n +3 /proc/net/dev | grep -qv '^ *lo:'; then
	exec bwrap --dev-bind / / --unshare-net --die-with-parent "$office/program/soffice" "$@"
fi
exec "$office/program/soffice" "$@"
