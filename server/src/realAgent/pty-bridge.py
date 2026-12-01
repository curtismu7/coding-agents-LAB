# The lab's pty bridge: Python 3 standard library only (no native Node module). It runs ONE program under a pseudo-terminal of a given size, copies the
# program's output to stdout and stdin to the program, and kills the whole process group when it is told to stop or its stdin closes.
#   python3 pty-bridge.py ROWS COLS PROGRAM [ARGS...]
import fcntl, os, pty, select, signal, struct, sys, termios

rows, cols, argv = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3:]
size = struct.pack('HHHH', rows, cols, 0, 0)
pid, fd = pty.fork()
if pid == 0:
    fcntl.ioctl(0, termios.TIOCSWINSZ, size)
    os.execv(argv[0], argv)
fcntl.ioctl(fd, termios.TIOCSWINSZ, size)


def kill_all(*_):
    for target, fn in ((pid, os.killpg), (pid, os.kill)):
        try:
            fn(target, signal.SIGKILL)
        except Exception:
            pass
    os._exit(0)


signal.signal(signal.SIGTERM, kill_all)
signal.signal(signal.SIGHUP, kill_all)
watch = [fd, 0]
while True:
    try:
        r, _, _ = select.select(watch, [], [], 0.5)
    except InterruptedError:
        continue
    if fd in r:
        try:
            d = os.read(fd, 65536)
        except OSError:
            d = b''
        if not d:
            break
        os.write(1, d)
    if 0 in r:
        d = os.read(0, 4096)
        if not d:
            kill_all()  # the lab went away: nothing keeps running
        else:
            os.write(fd, d)
try:
    os.waitpid(pid, 0)
except Exception:
    pass
kill_all()
