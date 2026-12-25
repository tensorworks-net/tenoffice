cd ~/tenoffice/tmp/doc/in; for f in *.doc; do LC_ALL=C grep -lUaP '_\0P\0i\0c\0t\0u\0r\0e\0B\0u\0l' "$f" 2>/dev/null; done | head -5
