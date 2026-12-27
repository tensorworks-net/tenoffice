# Report every occurrence with its part. The --json output for large, exploratory
# corpus runs groups numeric values and reports just the first part per problem.
import collections, json, os, runpy, sys

script = sys.argv[1]
if script not in ('docx.rules.py', 'docx.validate.py', 'pptx.rules.py', 'pptx.validate.py', 'xlsx.validate.py'):
    raise ValueError('Unknown validator')
validator = runpy.run_path(os.path.join(os.path.dirname(__file__), '..', script))

def findings(path):
    if script == 'pptx.rules.py':
        file = validator['File'](path)
        try: yield from validator['problems'](file)
        finally: file.zip.close()
    elif script == 'docx.rules.py': yield from validator['problems'](path)
    else: yield from validator['problems'](path, exact=True)

answers = {}
for path in sys.argv[2:]:
    try:
        counts = collections.Counter(findings(path))
        answer = [{'what': what, 'detail': part, 'count': count} for (what, part), count in counts.items()]
    except Exception as error:
        answer = [{'what': f'{type(error).__name__}: {str(error)[:200]}', 'detail': '', 'count': 1}]
    answers[os.path.basename(path)] = answer
print(json.dumps(answers))
