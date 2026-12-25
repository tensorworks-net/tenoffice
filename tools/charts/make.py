# Makes workbooks with charts of every kind and option, for looking at and for tests:
#   ~/tenoffice/venv/bin/python -I tools/charts/make.py <directory>
# The first ones have the data of the examples in XlsxWriter's documentation, of which there are pictures from Excel.
import sys, os, datetime
import xlsxwriter

out = sys.argv[1]
os.makedirs(out, exist_ok=True)

class Book:
    def __init__(self, name):
        self.book = xlsxwriter.Workbook(os.path.join(out, name + '.xlsx'))
        self.sheet = self.book.add_worksheet()
        self.count = 0
        self.row = 0

    def data(self, columns, format=None):
        first = self.column if hasattr(self, 'column') else 0
        self.column = first + len(columns)
        for i, values in enumerate(columns):
            for j, value in enumerate(values):
                if isinstance(value, (datetime.date, datetime.datetime)): self.sheet.write_datetime(j, first + i, value, self.book.add_format({'num_format': 'dd/mm/yyyy'}))
                else: self.sheet.write(j, first + i, value, format)
        return lambda i, a=0, b=None: ['Sheet1', a, first + i, (len(columns[i]) if b is None else b) - 1, first + i]

    def chart(self, options, series, size=None, then=None):
        chart = self.book.add_chart(options)
        for one in series: chart.add_series(one)
        if then: then(chart)
        if size: chart.set_size({'width': size[0], 'height': size[1]})
        self.sheet.insert_chart(self.count * 16, 20, chart)
        self.count += 1
        return chart

    def close(self): self.book.close()

def named(title, x='Test number', y='Sample length (mm)', style=None):
    def then(chart):
        chart.set_title({'name': title})
        if x: chart.set_x_axis({'name': x})
        if y: chart.set_y_axis({'name': y})
        if style: chart.set_style(style)
    return then

# As in the documentation: the names of the pictures, without the number, are those of the examples.
SIZE = (527, 269) # what the pictures have, in pixels
b = Book('documentation')
bars = [['Number', 2, 3, 4, 5, 6, 7], ['Batch 1', 10, 40, 50, 20, 10, 50], ['Batch 2', 30, 60, 70, 50, 40, 30]]
at = b.data(bars)
def pair(at, **more): return [{'name': at(i, 0, 1), 'categories': at(0, 1), 'values': at(i, 1), **more} for i in (1, 2)]
for i, (options, title) in enumerate([({'type': 'column'}, 'Results of sample analysis'), ({'type': 'column', 'subtype': 'stacked'}, 'Stacked Chart'), ({'type': 'column', 'subtype': 'percent_stacked'}, 'Percent Stacked Chart')]):
    b.chart(options, pair(at), SIZE, named(title, style=11 + i))
for i, (options, title) in enumerate([({'type': 'bar'}, 'Results of sample analysis'), ({'type': 'bar', 'subtype': 'stacked'}, 'Stacked Chart'), ({'type': 'bar', 'subtype': 'percent_stacked'}, 'Percent Stacked Chart')]):
    b.chart(options, pair(at), SIZE, named(title, style=11 + i))
area = b.data([['Number', 2, 3, 4, 5, 6, 7], ['Batch 1', 40, 40, 50, 30, 25, 50], ['Batch 2', 30, 25, 30, 10, 5, 10]])
for i, (options, title) in enumerate([({'type': 'area'}, 'Results of sample analysis'), ({'type': 'area', 'subtype': 'stacked'}, 'Stacked Chart'), ({'type': 'area', 'subtype': 'percent_stacked'}, 'Percent Stacked Chart')]):
    b.chart(options, pair(area), SIZE, named(title, style=11 + i))
b.chart({'type': 'line'}, pair(at), SIZE, named('Results of sample analysis', style=10))
b.chart({'type': 'line', 'subtype': 'stacked'}, pair(at), SIZE, named('Stacked Chart', style=12))
b.chart({'type': 'line', 'subtype': 'percent_stacked'}, pair(at), SIZE, named('Percent Stacked Chart', style=13))
for i, (subtype, title) in enumerate([(None, 'Results of sample analysis'), ('straight_with_markers', 'Straight line with markers'), ('straight', 'Straight line'), ('smooth_with_markers', 'Smooth line with markers'), ('smooth', 'Smooth line')]):
    b.chart({'type': 'scatter', **({'subtype': subtype} if subtype else {})}, pair(at), SIZE, named(title, style=11 + i))
radar = b.data([['Number', 2, 3, 4, 5, 6, 7], ['Batch 1', 30, 60, 70, 50, 40, 30], ['Batch 2', 25, 40, 50, 30, 50, 40]])
for i, (subtype, title) in enumerate([(None, 'Results of sample analysis'), ('with_markers', 'Radar Chart With Markers'), ('filled', 'Filled Radar Chart')]):
    b.chart({'type': 'radar', **({'subtype': subtype} if subtype else {})}, pair(radar), SIZE, named(title, None, None, style=11 + i))
pie = b.data([['Category', 'Apple', 'Cherry', 'Pecan'], ['Values', 60, 30, 10]])
one = {'name': 'Pie sales data', 'categories': pie(0, 1), 'values': pie(1, 1)}
b.chart({'type': 'pie'}, [one], SIZE, named('Popular Pie Types', None, None, style=10))
b.chart({'type': 'pie'}, [{**one, 'points': [{'fill': {'color': '#5ABA10'}}, {'fill': {'color': '#FE110E'}}, {'fill': {'color': '#CA5C05'}}]}], SIZE, named('Pie Chart with user defined colors', None, None))
b.chart({'type': 'pie'}, [one], SIZE, lambda c: (c.set_title({'name': 'Pie Chart with segment rotation'}), c.set_rotation(90)))
rings = b.data([['Category', 'Glazed', 'Chocolate', 'Cream'], ['Values', 50, 35, 15]])
b.chart({'type': 'doughnut'}, [{'name': 'Doughnut sales data', 'categories': rings(0, 1), 'values': rings(1, 1)}], SIZE, named('Popular Doughnut Types', None, None, style=10))
days = [datetime.date(2007, 1, d) for d in range(1, 6)]
stock = b.data([['Date', *days], ['High', 27.2, 25.03, 19.05, 20.34, 18.5], ['Low', 23.49, 19.55, 15.12, 17.84, 16.34], ['Close', 25.45, 23.05, 17.32, 20.45, 17.34]])
b.chart({'type': 'stock'}, [{'categories': stock(0, 1), 'values': stock(i, 1)} for i in (1, 2, 3)], SIZE, lambda c: (c.set_title({'name': 'High-Low-Close'}), c.set_x_axis({'name': 'Date'}), c.set_y_axis({'name': 'Share price'})))
simple = b.data([[1, 2, 3, 4, 5], [2, 4, 6, 8, 10], [3, 6, 9, 12, 15]])
b.chart({'type': 'column'}, [{'values': simple(i)} for i in (0, 1, 2)], SIZE)
b.chart({'type': 'column'}, [{'values': simple(i)} for i in (0, 1, 2)], SIZE, lambda c: c.set_legend({'position': 'bottom'}))
line = b.chart({'type': 'column'}, [{'name': at(1, 0, 1), 'categories': at(0, 1), 'values': at(1, 1)}], SIZE, named('Combined chart - same Y axis'))
second = b.book.add_chart({'type': 'line'}); second.add_series({'name': at(2, 0, 1), 'categories': at(0, 1), 'values': at(2, 1)}); line.combine(second)
line = b.chart({'type': 'column'}, [{'name': at(1, 0, 1), 'categories': at(0, 1), 'values': at(1, 1)}], SIZE, named('Combine chart - secondary Y axis'))
second = b.book.add_chart({'type': 'line'}); second.add_series({'name': at(2, 0, 1), 'categories': at(0, 1), 'values': at(2, 1), 'y2_axis': True}); second.set_y2_axis({'name': 'Target length (mm)'}); line.combine(second)
pareto = b.data([['Reason', 'Traffic', 'Child care', 'Public Transport', 'Weather', 'Overslept', 'Emergency'], ['Number', 60, 40, 20, 15, 10, 5], ['Percentage', 0.44, 0.667, 0.8, 0.9, 0.967, 1]])
line = b.chart({'type': 'column'}, [{'categories': pareto(0, 1), 'values': pareto(1, 1)}], SIZE, lambda c: (c.set_title({'name': 'Reasons for lateness'}), c.set_y_axis({'name': 'Respondents (number)', 'min': 0, 'max': 120}), c.set_legend({'none': True})))
second = b.book.add_chart({'type': 'line'}); second.add_series({'categories': pareto(0, 1), 'values': pareto(2, 1), 'y2_axis': True, 'marker': {'type': 'automatic'}}); second.set_y2_axis({'num_format': '0.0%', 'max': 1}); line.combine(second)
b.chart({'type': 'column'}, pair(at), SIZE, lambda c: (named('Chart with Data Table')(c), c.set_table()))
b.chart({'type': 'column'}, pair(at), SIZE, lambda c: (named('Data Table with legend keys')(c), c.set_table({'show_keys': True}), c.set_legend({'none': True})))
def plain(at, *more): return [{'categories': at(0, 1), 'values': at(i + 1, 1), **one} for i, one in enumerate(more)]
b.chart({'type': 'line'}, plain(at, {'trendline': {'type': 'polynomial', 'order': 3}}, {'trendline': {'type': 'linear'}}), SIZE, lambda c: c.set_title({'name': 'Chart with Trendlines'}))
b.chart({'type': 'line'}, plain(at, {'data_labels': {'value': True}, 'marker': {'type': 'automatic'}}, {}), SIZE, lambda c: c.set_title({'name': 'Chart with Data Labels and Markers'}))
b.chart({'type': 'line'}, plain(at, {'y_error_bars': {'type': 'standard_error'}}, {}), SIZE, lambda c: c.set_title({'name': 'Chart with Error Bars'}))
b.chart({'type': 'line'}, plain(at, {}, {}), SIZE, lambda c: (c.set_title({'name': 'Chart with Up-Down Bars'}), c.set_up_down_bars()))
b.chart({'type': 'line'}, plain(at, {}, {}), SIZE, lambda c: (c.set_title({'name': 'Chart with High-Low Lines'}), c.set_high_low_lines()))
b.chart({'type': 'line'}, plain(at, {}, {}), SIZE, lambda c: (c.set_title({'name': 'Chart with Drop Lines'}), c.set_drop_lines()))
units = b.data([[1000, 2000, 3000, 4000, 5000], [10e6, 25e6, 30e6, 22e6, 30e6]])
b.chart({'type': 'scatter', 'subtype': 'straight_with_markers'}, [{'categories': units(0), 'values': units(1)}], SIZE, lambda c: (c.set_y_axis({'display_units': 'millions', 'major_gridlines': {'visible': True}}), c.set_x_axis({'display_units': 'thousands'}), c.set_legend({'none': True})))
b.close()

# What XlsxWriter does not make: charts in three dimensions, surfaces and bubbles, by openpyxl.
from openpyxl import Workbook
from openpyxl.chart import BarChart3D, LineChart3D, AreaChart3D, PieChart3D, SurfaceChart, SurfaceChart3D, BubbleChart, Reference, Series, ProjectedPieChart
from openpyxl.chart.series import DataPoint
from openpyxl.chart.axis import SeriesAxis
from openpyxl.chart.data_source import NumData, NumVal, StrData, StrVal
from openpyxl.chart.layout import Layout
from openpyxl.chart.label import DataLabelList
from openpyxl.chart._3d import View3D

wb = Workbook(); ws = wb.active
for row in [['', 'North', 'South', 'West'], ['Q1', 30, 40, 25], ['Q2', 50, 30, 35], ['Q3', 25, 45, 60], ['Q4', 60, 20, 45]]: ws.append(row)
surface = [[''] + list(range(10, 60, 10))] + [[f'{t}'] + [abs(((t * 7 + x * x) % 97) - 40) * 4 for x in range(1, 6)] for t in range(10, 100, 10)]
for i, row in enumerate(surface):
    for j, value in enumerate(row): ws.cell(i + 10, j + 1, value)
place = [0]
def cached(source):
    # openpyxl leaves out the values, which only Excel would fill in
    for name, data, value in (('numRef', NumData, NumVal), ('strRef', StrData, StrVal)):
        reference = getattr(source, name, None)
        if reference is None: continue
        cells = [cell.value for row in ws[reference.f.split('!')[1]] for cell in (row if isinstance(row, tuple) else (row,))] if ':' in reference.f else [ws[reference.f.split('!')[1]].value]
        points = [value(idx=i, v=str(cell)) if value is StrVal else value(idx=i, v=cell) for i, cell in enumerate(cells) if cell is not None and cell != '']
        setattr(reference, 'numCache' if name == 'numRef' else 'strCache', data(ptCount=len(cells), pt=points))
def add(chart, title, view=None, size=(14, 7.5)):
    chart.title = title
    chart.title.overlay = False
    if chart.legend: chart.legend.overlay = False
    if hasattr(chart, 'wireframe') and chart.wireframe is None: chart.wireframe = False
    for series in chart.series:
        if series.tx: cached(series.tx)
        for part in (series.cat, series.val, series.xVal, series.yVal, series.bubbleSize):
            if part is None: continue
            if part is series.cat: part.numRef, part.strRef = None, __import__('openpyxl').chart.data_source.StrRef(f=(part.numRef or part.strRef).f)
            cached(part)
    chart.width, chart.height = size
    if view: chart.view3D = View3D(**view)
    for name in ('x_axis', 'y_axis', 'z_axis'):
        axis = getattr(chart, name, None)
        if axis is not None: axis.delete = False
    ws.add_chart(chart, f'H{1 + place[0] * 16}'); place[0] += 1
    return chart
data, names = Reference(ws, min_col=2, max_col=4, min_row=1, max_row=5), Reference(ws, min_col=1, min_row=2, max_row=5)
USUAL = {'rotX': 15, 'rotY': 20, 'rAngAx': True}
def three(kind, title, view=USUAL, **options):
    chart = kind()
    chart.add_data(data, titles_from_data=True); chart.set_categories(names)
    for name, value in options.items(): setattr(chart, name, value)
    return add(chart, title, view)
three(BarChart3D, 'Clustered columns', grouping='clustered')
three(BarChart3D, 'Stacked columns', grouping='stacked')
three(BarChart3D, '100% bars', grouping='percentStacked', type='bar')
three(BarChart3D, 'Clustered bars', grouping='clustered', type='bar')
three(BarChart3D, 'Columns in depth', grouping='standard')
three(BarChart3D, 'In depth, in perspective', {'rotX': 20, 'rotY': 30, 'rAngAx': False, 'perspective': 30}, grouping='standard')
three(BarChart3D, 'From the other side', {'rotX': 20, 'rotY': 330, 'rAngAx': False, 'perspective': 30}, grouping='standard')
three(BarChart3D, 'From behind', {'rotX': 20, 'rotY': 200, 'rAngAx': False, 'perspective': 60}, grouping='standard')
for shape in ('cylinder', 'cone', 'pyramid', 'coneToMax', 'pyramidToMax'): three(BarChart3D, shape, grouping='clustered', shape=shape)
three(BarChart3D, 'Stacked cones', grouping='stacked', shape='cone')
three(BarChart3D, 'Lying pyramids', grouping='stacked', shape='pyramid', type='bar')
three(BarChart3D, 'Lying cylinders', grouping='clustered', shape='cylinder', type='bar')
three(LineChart3D, 'Lines', {'rotX': 15, 'rotY': 20, 'rAngAx': False, 'perspective': 30})
three(AreaChart3D, 'Areas in depth', {'rotX': 15, 'rotY': 20, 'rAngAx': False, 'perspective': 30}, grouping='standard')
three(AreaChart3D, 'Stacked areas', grouping='stacked')
def pie3(title, view, explode=None, labels=False):
    chart = PieChart3D(); chart.add_data(Reference(ws, min_col=2, min_row=1, max_row=5), titles_from_data=True); chart.set_categories(names)
    if explode is not None: chart.series[0].dPt = [DataPoint(idx=explode, explosion=25)]
    if labels: chart.dataLabels = DataLabelList(); chart.dataLabels.showPercent = True; chart.dataLabels.showCatName = True
    return add(chart, title, view)
pie3('A pie', {'rotX': 30, 'rotY': 0, 'perspective': 30})
pie3('Exploded, turned', {'rotX': 45, 'rotY': 120, 'perspective': 30}, 1, True)
for kind, title, view in ((SurfaceChart3D, 'A surface', {'rotX': 15, 'rotY': 20, 'rAngAx': False, 'perspective': 30}), (SurfaceChart, 'A contour', {'rotX': 90, 'rotY': 0, 'perspective': 0}), (SurfaceChart3D, 'A wireframe', {'rotX': 25, 'rotY': 40, 'rAngAx': False, 'perspective': 30}), (SurfaceChart, 'Contour lines', {'rotX': 90, 'rotY': 0, 'perspective': 0})):
    chart = kind(); chart.add_data(Reference(ws, min_col=2, max_col=6, min_row=10, max_row=19), titles_from_data=True); chart.set_categories(Reference(ws, min_col=1, min_row=11, max_row=19))
    if title in ('A wireframe', 'Contour lines'): chart.wireframe = True
    add(chart, title, view, (14, 9))
wb.save(os.path.join(out, 'three.xlsx'))

# Options, one or two a chart.
b = Book('options')
months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun']
at = b.data([['Month'] + months, ['Alpha', 12, 19, 3, 25, 14, 9], ['Beta', 7, -4, 11, 16, -8, 5], ['Gamma', 1, 12, 140, 1600, 9000, 45000], ['Small', 0.2, 0.35, 0.5, 0.15, 0.6, 0.45]])
def one(i, **more): return {'name': at(i, 0, 1), 'categories': at(0, 1), 'values': at(i, 1), **more}
WIDE = (480, 288)
def titled(name, x=None, y=None, legend=None, **more):
    def then(chart):
        chart.set_title({'name': name, **more.get('title', {})})
        if x is not None: chart.set_x_axis(x)
        if y is not None: chart.set_y_axis(y)
        if legend is not None: chart.set_legend(legend)
        for method, options in more.items():
            if method != 'title': getattr(chart, method)(options)
    return then
pie = [one(1)]
b.chart({'type': 'column'}, [one(3)], WIDE, titled('Logarithmic', y={'log_base': 10, 'minor_gridlines': {'visible': True}}))
b.chart({'type': 'column'}, [one(1), one(2)], WIDE, titled('Both axes reversed', x={'reverse': True}, y={'reverse': True}))
b.chart({'type': 'column'}, [one(1), one(2)], WIDE, titled('Axes cross at 10 and at category 3', x={'crossing': 3}, y={'crossing': 10}))
b.chart({'type': 'bar'}, [one(1), one(2)], WIDE, titled('Bars, categories from the top', y={'reverse': True}, x={'crossing': 'max'}))
b.chart({'type': 'column'}, [one(2)], WIDE, titled('Labels low, negative inverted', x={'label_position': 'low'}))
b.chart({'type': 'column'}, [one(2, invert_if_negative=True, fill={'color': '#4472C4'}, invert_if_negative_color='#FF6600')], WIDE, titled('Inverted color'))
b.chart({'type': 'line'}, [one(1), one(2)], WIDE, titled('Turned labels, both titles', x={'num_font': {'rotation': 45}, 'name': 'A month'}, y={'name': 'Some value', 'num_format': '0.00'}))
b.chart({'type': 'line'}, [one(1), one(2)], WIDE, titled('Upright labels, title lying', x={'num_font': {'rotation': 90}}, y={'name': 'Value', 'name_font': {'rotation': 0}}))
b.chart({'type': 'column'}, [one(1), one(2)], WIDE, titled('Interval 2, ticks inside', x={'interval_unit': 2, 'interval_tick': 1, 'major_tick_mark': 'inside', 'minor_tick_mark': 'outside'}, y={'min': -20, 'max': 40, 'major_unit': 15, 'minor_unit': 5, 'minor_tick_mark': 'cross'}))
b.chart({'type': 'column'}, [one(3)], WIDE, titled('In thousands', y={'display_units': 'thousands', 'display_units_visible': True}))
for where in ('top', 'left', 'overlay_right', 'top_right', 'none'):
    b.chart({'type': 'column'}, [one(1), one(2)], WIDE, titled(f'Legend: {where}', legend={'position': where}))
b.chart({'type': 'column'}, [one(1), one(2), one(4)], WIDE, titled('Legend without the second, with a border', legend={'position': 'bottom', 'delete_series': [1], 'border': {'color': 'red'}, 'fill': {'color': '#FFFFCC'}, 'font': {'size': 12, 'bold': True}}))
b.chart({'type': 'column'}, [one(1), one(2)], WIDE, titled('All set by hand', legend={'layout': {'x': 0.1, 'y': 0.8, 'width': 0.4, 'height': 0.12}}, title={'layout': {'x': 0.5, 'y': 0.05}}, set_plotarea={'layout': {'x': 0.2, 'y': 0.25, 'width': 0.6, 'height': 0.4}, 'fill': {'color': '#EEEEFF'}}))
for kind, positions in (('column', ('center', 'inside_end', 'inside_base', 'outside_end')), ('line', ('above', 'below', 'left', 'right', 'center')), ('pie', ('center', 'inside_end', 'outside_end', 'best_fit'))):
    for position in positions: b.chart({'type': kind}, [one(1, data_labels={'value': True, 'position': position})], (360, 216), titled(f'{kind}: {position}'))
b.chart({'type': 'pie'}, [one(1, data_labels={'category': True, 'percentage': True, 'leader_lines': True, 'position': 'outside_end', 'separator': '\n'})], WIDE, titled('Names and shares', legend={'none': True}))
b.chart({'type': 'column'}, [one(1, data_labels={'value': True, 'series_name': True, 'legend_key': True, 'separator': ';', 'num_format': '#,##0.00', 'font': {'color': 'red', 'rotation': -45}})], WIDE, titled('Labels with everything'))
b.chart({'type': 'column'}, [one(1, data_labels={'value': True, 'custom': [{'value': 'First'}, {'delete': True}, {'value': '=Sheet1!$A$4', 'font': {'color': 'green'}}, None, {'border': {'color': 'blue'}, 'fill': {'color': 'yellow'}}]})], WIDE, titled('Labels of their own'))
marks = ['square', 'diamond', 'triangle', 'x', 'star', 'short_dash', 'long_dash', 'circle', 'plus']
b.chart({'type': 'line'}, [{'name': kind, 'values': at(1, 1), 'categories': at(0, 1), 'marker': {'type': kind, 'size': 8, 'border': {'color': 'black'}, 'fill': {'color': 'yellow'}}, 'y2_axis': i > 4} for i, kind in enumerate(marks)], WIDE, titled('Markers'))
b.chart({'type': 'column'}, [one(1, pattern={'pattern': 'light_upward_diagonal', 'fg_color': 'red', 'bg_color': 'yellow'}), one(4, y2_axis=True, gradient={'colors': ['#DDEBCF', '#9CB86E', '#156B13']})], WIDE, titled('A pattern, a gradient'))
b.chart({'type': 'column'}, [one(1, points=[{'fill': {'color': 'red'}}, None, {'fill': {'color': 'green'}, 'border': {'color': 'black', 'width': 2}}], gap=20, overlap=50), one(2)], WIDE, titled('Points of their own, narrow gaps'))
for kind, options in (('linear', {'display_equation': True, 'display_r_squared': True}), ('polynomial', {'order': 3, 'display_equation': True}), ('moving_average', {'period': 2}), ('exponential', {'forward': 0.5, 'backward': 0.5}), ('power', {}), ('log', {'display_r_squared': True})):
    b.chart({'type': 'scatter'}, [{'name': kind, 'categories': at(4, 1), 'values': at(1, 1), 'trendline': {'type': kind, 'name': 'Trend', 'line': {'color': 'red', 'dash_type': 'dash'}, **options}}], (360, 216), titled(f'Trend: {kind}'))
for kind, more in (('standard_error', {}), ('fixed', {'value': 5}), ('percentage', {'value': 30, 'end_style': 0}), ('standard_deviation', {'value': 1, 'direction': 'plus'}), ('custom', {'plus_values': [1, 2, 3, 4, 5, 6], 'minus_values': [6, 5, 4, 3, 2, 1], 'direction': 'both'})):
    b.chart({'type': 'line'}, [one(1, y_error_bars={'type': kind, **more})], (360, 216), titled(f'Errors: {kind}'))
b.chart({'type': 'scatter', 'subtype': 'smooth_with_markers'}, [{'categories': at(1, 1), 'values': at(2, 1), 'x_error_bars': {'type': 'fixed', 'value': 2}, 'y_error_bars': {'type': 'fixed', 'value': 3}}], WIDE, titled('Errors both ways'))
b.chart({'type': 'column'}, [one(1), one(2)], WIDE, titled('Data table', set_table={'show_keys': True}))
b.chart({'type': 'line'}, [one(1), one(2)], WIDE, titled('Drop lines and bars', set_drop_lines={'line': {'color': 'red', 'dash_type': 'dash'}}, set_up_down_bars={'up': {'fill': {'color': '#00B050'}}, 'down': {'fill': {'color': 'red'}}}))
gaps = b.data([['x', 'a', 'b', 'c', 'd', 'e', 'f'], ['Gaps', 3, 5, None, 4, None, 6]])
for how in ('gap', 'zero', 'span'): b.chart({'type': 'line'}, [{'name': 'Gaps', 'categories': gaps(0, 1), 'values': gaps(1, 1), 'marker': {'type': 'automatic'}}], (360, 216), titled(f'Blanks: {how}', show_blanks_as=how))
days = [datetime.date(2024, 1, 1) + datetime.timedelta(days=23 * i) for i in range(14)]
dated = b.data([['Day'] + days, ['Price'] + [20 + (i * 7) % 11 for i in range(14)]])
def dates(**more): return [{'name': dated(1, 0, 1), 'categories': dated(0, 1), 'values': dated(1, 1), **more}]
b.chart({'type': 'line'}, dates(), WIDE, titled('Dates', x={'date_axis': True}))
b.chart({'type': 'column'}, dates(), WIDE, titled('Dates, every two months', x={'date_axis': True, 'major_unit': 2, 'major_unit_type': 'months', 'num_format': 'mmm yy'}))
b.chart({'type': 'area'}, dates(), WIDE, titled('Dates as text', x={'text_axis': True}))
levels = b.data([['', 'North', None, 'South', None, None], ['', 'Ann', 'Bob', 'Cid', 'Dee', 'Eve'], ['Sold', 4, 7, 3, 6, 5]])
b.chart({'type': 'column'}, [{'name': levels(2, 0, 1), 'categories': ['Sheet1', 1, levels(0)[2], 5, levels(1)[2]], 'values': levels(2, 1)}], WIDE, titled('Two levels'))
b.chart({'type': 'bar'}, [{'name': levels(2, 0, 1), 'categories': ['Sheet1', 1, levels(0)[2], 5, levels(1)[2]], 'values': levels(2, 1)}], WIDE, titled('Two levels, lying'))
long = b.data([['', 'A rather long name of a category', 'Another one that needs some room', 'And a third name that goes on', 'The last of these names'], ['Long', 4, 7, 3, 6]])
for kind in ('column', 'bar', 'pie', 'radar'): b.chart({'type': kind}, [{'name': 'Long', 'categories': long(0, 1), 'values': long(1, 1)}], WIDE, titled(f'Long names: {kind}'))
b.chart({'type': 'column'}, [{'name': 'Many', 'categories': [*dated(0, 1)], 'values': dated(1, 1)}], (240, 160), titled('Small, many names'))
b.chart({'type': 'doughnut'}, [one(1), one(4)], WIDE, titled('Two rings, turned', set_hole_size=30, set_rotation=90))
b.chart({'type': 'pie'}, [one(1, points=[None, None, None, {'fill': {'color': 'red'}, 'border': {'color': 'white'}}])], WIDE, titled('Turned, a red slice', set_rotation=120))
bubbles = b.data([['x', 1, 2, 3, 4], ['y', 4, 2, 5, 3], ['size', 3, 9, -4, 6]])
b.chart({'type': 'scatter', 'subtype': 'straight'}, [{'categories': bubbles(0, 1), 'values': bubbles(1, 1)}, {'categories': bubbles(1, 1), 'values': bubbles(2, 1), 'y2_axis': True}], WIDE, titled('Scatter on two axes'))
b.chart({'type': 'stock'}, [one(1), one(4), one(2)], WIDE, titled('Stock', set_high_low_lines={'line': {'color': 'blue'}}))
def styled(style):
    def then(chart): chart.set_style(style); chart.set_title({'name': f'Style {style}'})
    return then
for style in (1, 2, 3, 10, 18, 26, 34, 35, 42, 48): b.chart({'type': 'column'}, [one(1), one(2), one(4)], (360, 216), styled(style))
for style in (3, 18, 42): b.chart({'type': 'line', 'subtype': ''}, [one(1), one(2)], (360, 216), styled(style))
b.close()
