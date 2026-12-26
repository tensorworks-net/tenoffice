# Shows the output of a job (job.sh) until it is over, and returns its exit code; or 255 once nobody listens any more, which
# only a poll can tell while there is nothing to write.
import os, select, sys

job = sys.argv[1]
streams = {1: 'out', 2: 'err'}
listeners = select.poll()
for stream in streams: listeners.register(stream, 0)

def number(name, default=0):
    try: return int(open(f'{job}/{name}').read())
    except (FileNotFoundError, ValueError): return default

shown = {name: number(f'{name}.shown') for name in streams.values()}
try:
    while True:
        code = number('code', None)  # before the last look at what it wrote
        for stream, name in streams.items():
            if not os.path.exists(f'{job}/{name}'): continue
            with open(f'{job}/{name}', 'rb') as file:
                file.seek(shown[name])
                while chunk := file.read(65536):
                    while chunk:
                        written = os.write(stream, chunk)
                        chunk = chunk[written:]
                        shown[name] += written
                    with open(f'{job}/{name}.shown', 'w') as note: note.write(str(shown[name]))
        if code is not None: sys.exit(254 if code == 255 else code)  # 255 is a lost connection for ssh
        if listeners.poll(300): sys.exit(255)
        os.utime(f'{job}/seen')
except BrokenPipeError:
    os._exit(255)
