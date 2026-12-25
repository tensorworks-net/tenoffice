#!/usr/bin/env bash
# Installs the lab's toolchain on an Ubuntu machine. Safe to run again: a step whose version is already there is skipped.
#
#   bash toolchain.sh                 # everything
#   bash toolchain.sh node office     # only these steps
#
# Every version can be set from the environment, e.g. OFFICE_VERSION=26.8.4 bash toolchain.sh office
set -euo pipefail

LAB=${LAB:-$HOME/tenoffice}
NODE_VERSION=${NODE_VERSION:-26.15.1}
BUN_VERSION=${BUN_VERSION:-1.5.0}
OFFICE_VERSION=${OFFICE_VERSION:-26.8.4}
PLAYWRIGHT_VERSION=${PLAYWRIGHT_VERSION:-1.66.1}
OFFICE_MIRROR=${OFFICE_MIRROR:-https://download.documentfoundation.org/libreoffice/stable}
APT_PACKAGES=${APT_PACKAGES:-poppler-utils mupdf-tools imagemagick fontconfig fonttools qpdf unzip zip p7zip-full xz-utils jq ripgrep git tmux rsync curl python3-venv python3-pip libxml2-utils}
# Libraries the LibreOffice .debs need but do not declare.
OFFICE_LIBRARIES=${OFFICE_LIBRARIES:-libxinerama1 libdbus-1-3 libglib2.0-0t64 libcairo2 libcups2t64 libsm6 libice6 libxslt1.1 libnss3 libxrender1 libxext6}
PYTHON_PACKAGES=${PYTHON_PACKAGES:-openpyxl python-docx python-pptx odfpy xlsxwriter pillow numpy scikit-image fonttools brotli olefile lxml msoffcrypto-tool}
AGENT=${AGENT:-Mozilla/5.0 (compatible; fetch-client/1.0)}

OPT=$LAB/opt
export TMPDIR=$LAB/tmp
mkdir -p "$OPT" "$TMPDIR" "$LAB/downloads"

# download <url> <file>: resumes, and retries through an unsteady line.
download() {
	local url=$1 file=$2
	[ -s "$file" ] && return 0
	curl -fL -A "$AGENT" --retry 20 --retry-delay 5 --retry-all-errors --connect-timeout 20 --speed-limit 1000 --speed-time 60 -C - -o "$file.part" "$url"
	mv "$file.part" "$file"
}

link() { sudo ln -sfn "$1" "/usr/local/bin/$2"; }

apt() {
	export DEBIAN_FRONTEND=noninteractive
	sudo apt-get update -q
	# shellcheck disable=SC2086
	sudo -E apt-get install -yq --no-install-recommends $APT_PACKAGES $OFFICE_LIBRARIES
}

node() {
	local name=node-v$NODE_VERSION-linux-x64
	if [ ! -x "$OPT/$name/bin/node" ]; then
		download "https://nodejs.org/dist/v$NODE_VERSION/$name.tar.xz" "$LAB/downloads/$name.tar.xz"
		download "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt" "$LAB/downloads/$name.sums"
		(cd "$LAB/downloads" && grep " $name.tar.xz\$" "$name.sums" | sha256sum -c -)
		tar -xJf "$LAB/downloads/$name.tar.xz" -C "$OPT"
	fi
	ln -sfn "$name" "$OPT/node"
	for tool in node npm npx; do link "$OPT/node/bin/$tool" "$tool"; done
}

bun() {
	if [ ! -x "$OPT/bun-$BUN_VERSION/bun" ]; then
		download "https://github.com/oven-sh/bun/releases/download/bun-v$BUN_VERSION/bun-linux-x64.zip" "$LAB/downloads/bun-$BUN_VERSION.zip"
		mkdir -p "$OPT/bun-$BUN_VERSION"
		unzip -qoj "$LAB/downloads/bun-$BUN_VERSION.zip" -d "$OPT/bun-$BUN_VERSION"
		chmod +x "$OPT/bun-$BUN_VERSION/bun"
	fi
	ln -sfn "bun-$BUN_VERSION" "$OPT/bun"
	link "$OPT/bun/bun" bun
	link "$OPT/bun/bun" bunx
}

office() {
	local series=${OFFICE_VERSION%.*} name=LibreOffice_${OFFICE_VERSION}_Linux_x86-64_deb
	if ! /opt/libreoffice"$series"/program/soffice --version 2>/dev/null | grep -qF "$OFFICE_VERSION"; then
		download "$OFFICE_MIRROR/$OFFICE_VERSION/deb/x86_64/$name.tar.gz" "$LAB/downloads/$name.tar.gz"
		download "$OFFICE_MIRROR/$OFFICE_VERSION/deb/x86_64/$name.tar.gz.sha256" "$LAB/downloads/$name.sha256" || true
		if [ -s "$LAB/downloads/$name.sha256" ]; then
			echo "$(cut -d' ' -f1 "$LAB/downloads/$name.sha256")  $LAB/downloads/$name.tar.gz" | sha256sum -c -
		fi
		rm -rf "$TMPDIR/office" && mkdir -p "$TMPDIR/office"
		tar -xzf "$LAB/downloads/$name.tar.gz" -C "$TMPDIR/office"
		sudo dpkg -i "$TMPDIR"/office/*/DEBS/*.deb
		rm -rf "$TMPDIR/office"
	fi
	# Not a link: soffice with only the lab's fonts, unless FONTCONFIG_FILE says otherwise.
	sudo rm -f /usr/local/bin/soffice
	sudo tee /usr/local/bin/soffice >/dev/null <<-END
		#!/bin/sh
		[ -n "\$FONTCONFIG_FILE" ] || [ ! -f "$LAB/fonts.conf" ] || export FONTCONFIG_FILE="$LAB/fonts.conf"
		exec /opt/libreoffice$series/program/soffice "\$@"
	END
	sudo chmod 755 /usr/local/bin/soffice
	soffice --version
}

python() {
	[ -x "$LAB/venv/bin/python" ] || python3 -m venv "$LAB/venv"
	# shellcheck disable=SC2086
	"$LAB/venv/bin/pip" install -q --upgrade pip $PYTHON_PACKAGES
}

browser() {
	mkdir -p "$OPT/playwright"
	cd "$OPT/playwright"
	[ -f package.json ] || echo '{"private":true}' >package.json
	/usr/local/bin/npm install --no-fund --no-audit "playwright@$PLAYWRIGHT_VERSION"
	/usr/local/bin/npx playwright install --with-deps chromium
}

versions() {
	echo "node $(/usr/local/bin/node --version)"
	echo "bun $(/usr/local/bin/bun --version)"
	soffice --version
	pdftotext -v 2>&1 | head -1
	mutool -v 2>&1 | head -1
	magick --version | head -1
	qpdf --version | head -1
	fc-list --version 2>&1 | head -1
	rg --version | head -1
	jq --version
	"$LAB/venv/bin/python" --version
	"$LAB/venv/bin/pip" list --format=freeze 2>/dev/null | grep -iE "^($(echo "$PYTHON_PACKAGES" | tr ' ' '|'))=="
	(cd "$OPT/playwright" && /usr/local/bin/npx playwright --version)
	ls "${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"
}

steps=("$@")
[ ${#steps[@]} -gt 0 ] || steps=(apt node bun python browser office versions)
for step in "${steps[@]}"; do
	echo "== $step"
	"$step"
done
echo "== done"
