# Prints a page of the web to a PDF as Safari's engine does it, on A4: python3 -I tools/webkit-print.py <page.html> <out.pdf>
# It needs WebKitGTK for Python (gir1.2-webkit2-4.1), and a screen: xvfb-run -a.
import os
import sys

import gi

gi.require_version('Gtk', '3.0')
gi.require_version('WebKit2', '4.1')
from gi.repository import GLib, Gtk, WebKit2

source, out = (os.path.abspath(name) for name in sys.argv[1:3])
window, view = Gtk.OffscreenWindow(), WebKit2.WebView()
window.set_default_size(800, 600)
window.add(view)
window.show_all()


def stop(message=None):
    if message:
        print(message, file=sys.stderr)
    Gtk.main_quit()


def print_it():
    settings, setup, operation = Gtk.PrintSettings(), Gtk.PageSetup(), WebKit2.PrintOperation.new(view)
    settings.set('output-uri', 'file://' + out)
    settings.set('output-file-format', 'pdf')
    settings.set_printer('Print to File')
    setup.set_paper_size(Gtk.PaperSize.new('iso_a4'))
    for side in ('top', 'bottom', 'left', 'right'):
        getattr(setup, f'set_{side}_margin')(0, Gtk.Unit.POINTS)
    operation.set_print_settings(settings)
    operation.set_page_setup(setup)
    operation.connect('finished', lambda _: stop())
    operation.connect('failed', lambda _, error: stop(error.message))
    operation.print_()


def loaded(_, event):
    if event == WebKit2.LoadEvent.FINISHED:
        GLib.timeout_add(800, print_it)    # the fonts come after the page


view.connect('load-changed', loaded)
view.load_uri('file://' + source)
GLib.timeout_add_seconds(60, lambda: stop('It takes too long'))
Gtk.main()
