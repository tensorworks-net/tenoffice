# Makes presentations that show what shapes can look like, one thing in each cell of a grid, for tools/drawing/sheets.ts
# to compare our rendering with LibreOffice's:  python sheets.py <directory with preset names> <output directory>
import json
import sys
from pathlib import Path

from lxml import etree
from pptx import Presentation
from pptx.util import Emu

A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
P = 'http://schemas.openxmlformats.org/presentationml/2006/main'
PT = 12700
WIDTH, HEIGHT = 960, 720
names = json.loads(Path(sys.argv[1]).read_text())
out = Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)

BLUE = '<a:solidFill><a:srgbClr val="9DC3E6"/></a:solidFill>'
LINE = '<a:ln w="12700"><a:solidFill><a:srgbClr val="1F4E79"/></a:solidFill></a:ln>'


def solid(color):
    return f'<a:solidFill><a:srgbClr val="{color}"/></a:solidFill>'


def adjustments(values):
    return '<a:avLst>' + ''.join(f'<a:gd name="{name}" fmla="val {value}"/>' for name, value in (values or {}).items()) + '</a:avLst>'


def shape(preset='rect', adjust=None, look=BLUE + LINE, body='', text='', xfrm='', connector=False):
    geometry = f'<a:prstGeom prst="{preset}">{adjustments(adjust)}</a:prstGeom>'
    return dict(geometry=geometry, look=look, body=body or '<a:bodyPr/>', text=text, xfrm=xfrm)


def paragraph(text, props='', run=''):
    return f'<a:p>{props}<a:r><a:rPr lang="en-US" sz="1200" {run}><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:rPr><a:t>{text}</a:t></a:r></a:p>'


def sheet(name, cells, columns, rows, pad=0.18):
    deck = Presentation()
    deck.slide_width, deck.slide_height = Emu(WIDTH * PT), Emu(HEIGHT * PT)
    for start in range(0, len(cells), columns * rows):
        slide = deck.slides.add_slide(deck.slide_layouts[6])
        tree = slide.shapes._spTree
        for i, (label, cell) in enumerate(cells[start:start + columns * rows]):
            w, h = WIDTH / columns, HEIGHT / rows
            x, y = (i % columns) * w, (i // columns) * h
            box = [x + w * pad, y + h * pad, w * (1 - 2 * pad), h * (1 - 2 * pad) - 6]
            sx, sy, sw, sh = (round(v * PT) for v in box)
            tree.append(etree.fromstring(f'''<p:sp xmlns:p="{P}" xmlns:a="{A}"><p:nvSpPr><p:cNvPr id="{10 + 2 * i}" name="{label}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
                <p:spPr><a:xfrm {cell["xfrm"]}><a:off x="{sx}" y="{sy}"/><a:ext cx="{sw}" cy="{sh}"/></a:xfrm>{cell["geometry"]}{cell["look"]}</p:spPr>
                <p:txBody>{cell["body"]}<a:lstStyle/>{cell["text"] or "<a:p/>"}</p:txBody></p:sp>'''))
            tree.append(etree.fromstring(f'''<p:sp xmlns:p="{P}" xmlns:a="{A}"><p:nvSpPr><p:cNvPr id="{11 + 2 * i}" name="label"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
                <p:spPr><a:xfrm><a:off x="{round(x * PT)}" y="{round((y + h - 13) * PT)}"/><a:ext cx="{round(w * PT)}" cy="{12 * PT}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
                <p:txBody><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" wrap="none"/><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="en-US" sz="700"/><a:t>{label}</a:t></a:r></a:p></p:txBody></p:sp>'''))
    deck.save(out / f'{name}.pptx')


def main():
    shapes, warps = names['shapes'], names['warps']
    sheet('presets', [(name, shape(name)) for name in shapes], 12, 8)
    sheet('extremes', [(f'{name} {kind}', shape(name, values)) for name, known in shapes.items() for kind, values in (('low', {k: v['low'] for k, v in known.items()}), ('high', {k: v['high'] for k, v in known.items()})) if known], 12, 8)
    sheet('text-rects', [(name, shape(name, body='<a:bodyPr anchor="t"/>', text=paragraph('Mm ' * 12))) for name in shapes], 12, 8, 0.1)

    dashes = ['solid', 'dot', 'dash', 'lgDash', 'dashDot', 'lgDashDot', 'lgDashDotDot', 'sysDash', 'sysDot', 'sysDashDot', 'sysDashDotDot']
    cells = []
    for cap in ('flat', 'sq', 'rnd'):
        for dash in dashes:
            cells.append((f'{dash} {cap}', shape('line', look=f'<a:ln w="50800" cap="{cap}">{solid("333333")}<a:prstDash val="{dash}"/></a:ln>', xfrm='')))
    for compound in ('sng', 'dbl', 'thickThin', 'thinThick', 'tri'):
        cells.append((f'{compound}', shape('ellipse', look=f'<a:noFill/><a:ln w="101600" cmpd="{compound}">{solid("333333")}</a:ln>')))
    for join in ('<a:round/>', '<a:bevel/>', '<a:miter lim="800000"/>'):
        cells.append((join.strip('</>').split(' ')[0], shape('triangle', look=f'<a:noFill/><a:ln w="101600">{solid("333333")}{join}</a:ln>')))
    sheet('lines', cells, 6, 8)

    cells = []
    for kind in ('triangle', 'stealth', 'diamond', 'oval', 'arrow'):
        for w in ('sm', 'med', 'lg'):
            for length in ('sm', 'med', 'lg'):
                cells.append((f'{kind} w {w} len {length}', shape('line', look=f'<a:ln w="38100">{solid("333333")}<a:headEnd type="{kind}" w="{w}" len="{length}"/><a:tailEnd type="{kind}" w="{w}" len="{length}"/></a:ln>')))
        for width in (3175, 12700, 25400):
            cells.append((f'{kind} {width / 12700} pt', shape('curvedConnector3', look=f'<a:ln w="{width}">{solid("333333")}<a:headEnd type="{kind}"/><a:tailEnd type="{kind}"/></a:ln>')))
    sheet('arrows', cells, 6, 6)

    stops = '<a:gsLst><a:gs pos="0"><a:srgbClr val="FF0000"/></a:gs><a:gs pos="50000"><a:srgbClr val="FFFF00"/></a:gs><a:gs pos="100000"><a:srgbClr val="0000FF"/></a:gs></a:gsLst>'
    fills = [(f'lin {angle}{" scaled" if scaled else ""}', f'<a:gradFill>{stops}<a:lin ang="{angle * 60000}" scaled="{scaled}"/></a:gradFill>') for angle in (0, 30, 45, 90, 135, 200, 270) for scaled in (0, 1)]
    for path in ('circle', 'rect', 'shape'):
        for l, t in ((50000, 50000), (0, 0), (100000, 100000), (30000, 70000)):
            fills.append((f'{path} {l // 1000} {t // 1000}', f'<a:gradFill>{stops}<a:path path="{path}"><a:fillToRect l="{l}" t="{t}" r="{100000 - l}" b="{100000 - t}"/></a:path></a:gradFill>'))
    sheet('gradients', [(name, shape('roundRect', look=fill)) for name, fill in fills] + [(f'{name} turned', shape('roundRect', look=fill.replace('<a:gradFill>', f'<a:gradFill rotWithShape="{turns}">'), xfrm='rot="1800000"')) for name, fill in fills[2:3] + fills[14:15] for turns in (0, 1)], 6, 6)

    patterns = 'pct5 pct10 pct20 pct25 pct30 pct40 pct50 pct60 pct70 pct75 pct80 pct90 horz vert ltHorz ltVert dkHorz dkVert narHorz narVert dashHorz dashVert cross dnDiag upDiag ltDnDiag ltUpDiag dkDnDiag dkUpDiag wdDnDiag wdUpDiag dashDnDiag dashUpDiag diagCross smCheck lgCheck smGrid lgGrid dotGrid smConfetti lgConfetti horzBrick diagBrick solidDmnd openDmnd dotDmnd plaid sphere weave divot shingle wave trellis zigZag'.split()
    sheet('patterns', [(name, shape(look=f'<a:pattFill prst="{name}"><a:fgClr><a:srgbClr val="000000"/></a:fgClr><a:bgClr><a:srgbClr val="FFFFFF"/></a:bgClr></a:pattFill>')) for name in patterns], 9, 6)

    words = paragraph('The quick brown fox jumps over the lazy dog.')
    texts = []
    for vertical in ('horz', 'vert', 'vert270', 'eaVert', 'wordArtVert'):
        for anchor in ('t', 'ctr', 'b'):
            texts.append((f'{vertical} {anchor}', shape(look=LINE, body=f'<a:bodyPr vert="{vertical}" anchor="{anchor}"/>', text=words)))
    for transform in ('rot="2700000"', 'flipV="1"', 'flipH="1"', 'rot="2700000" flipV="1"'):
        texts.append((transform.replace('"', ''), shape('homePlate', look=BLUE, body='<a:bodyPr anchor="t"/>', text=words, xfrm=transform)))
    texts.append(('upright', shape(look=BLUE, body='<a:bodyPr upright="1"/>', text=words, xfrm='rot="2700000"')))
    texts.append(('rot 20', shape(look=BLUE, body='<a:bodyPr rot="1200000"/>', text=words)))
    texts.append(('wrap none', shape(look=LINE, body='<a:bodyPr wrap="none"/>', text=paragraph('This does not wrap at all'))))
    texts.append(('wrap none ctr', shape(look=LINE, body='<a:bodyPr wrap="none"/>', text=paragraph('This does not wrap at all', '<a:pPr algn="ctr"/>'))))
    texts.append(('anchorCtr', shape(look=LINE, body='<a:bodyPr anchorCtr="1"/>', text=paragraph('Short') + paragraph('A bit longer'))))
    texts.append(('columns', shape(look=LINE, body='<a:bodyPr numCol="2" spcCol="91440"/>', text=words + words)))
    texts.append(('insets', shape(look=LINE, body='<a:bodyPr lIns="360000" tIns="180000" rIns="0" bIns="0"/>', text=words)))
    texts.append(('bullets', shape(look=LINE, text=''.join(paragraph(t, f'<a:pPr marL="171450" indent="-171450">{b}</a:pPr>') for t, b in (('One', '<a:buFont typeface="Arial"/><a:buChar char="&#8226;"/>'), ('Two', '<a:buAutoNum type="arabicPeriod"/>'), ('Three', '<a:buAutoNum type="arabicPeriod"/>'), ('Four', '<a:buAutoNum type="romanUcParenBoth"/>'))))))
    texts.append(('spacing', shape(look=LINE, text=paragraph('Line one of a paragraph', '<a:pPr><a:lnSpc><a:spcPct val="150000"/></a:lnSpc><a:spcAft><a:spcPts val="600"/></a:spcAft></a:pPr>') + paragraph('After', '<a:pPr><a:lnSpc><a:spcPct val="80000"/></a:lnSpc></a:pPr>'))))
    texts.append(('shrunk', shape(look=LINE, body='<a:bodyPr><a:normAutofit fontScale="62500" lnSpcReduction="20000"/></a:bodyPr>', text=words + words + words)))
    sheet('text', texts, 7, 5, 0.12)

    sheet('warps', [(name, shape(look='<a:noFill/>' + LINE, body=f'<a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0"><a:prstTxWarp prst="{name}"><a:avLst/></a:prstTxWarp></a:bodyPr>', text='<a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="en-US" sz="1800"><a:solidFill><a:srgbClr val="C00000"/></a:solidFill></a:rPr><a:t>Warped text</a:t></a:r></a:p>')) for name in warps], 7, 6)

    effects = {
        'outer': '<a:outerShdw blurRad="50800" dist="101600" dir="2700000" algn="tl" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="60000"/></a:srgbClr></a:outerShdw>',
        'outer skew': '<a:outerShdw blurRad="76200" dir="13500000" sy="23000" kx="1200000" algn="br" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="40000"/></a:srgbClr></a:outerShdw>',
        'inner': '<a:innerShdw blurRad="114300" dist="50800" dir="2700000"><a:srgbClr val="000000"><a:alpha val="70000"/></a:srgbClr></a:innerShdw>',
        'glow': '<a:glow rad="139700"><a:srgbClr val="FFC000"><a:alpha val="60000"/></a:srgbClr></a:glow>',
        'soft': '<a:softEdge rad="127000"/>',
        'reflection': '<a:reflection blurRad="6350" stA="52000" endA="300" endPos="35000" dir="5400000" sy="-100000" algn="bl" rotWithShape="0"/>',
        'blur': '<a:blur rad="63500"/>',
    }
    sheet('effects', [(f'{name} {turn or "0"}'.replace('"', ''), shape('homePlate', look=f'{BLUE}<a:effectLst>{effect}</a:effectLst>', xfrm=turn, text=words)) for name, effect in effects.items() for turn in ('', 'rot="2700000"', 'flipH="1"')], 6, 4)


main()
