"""Boot a built Romeo kernel in QEMU and exercise its serial shell."""
import argparse
import json
import os
from pathlib import Path
import selectors
import subprocess
import time


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("kernel")
    parser.add_argument("--timeout", type=float, default=15)
    args = parser.parse_args()
    proc = subprocess.Popen(
        ["qemu-system-i386", "-cdrom" if Path(args.kernel).suffix == ".iso" else "-kernel", args.kernel, "-display", "none",
         "-serial", "stdio", "-monitor", "none", "-no-reboot", "-no-shutdown"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    selector = selectors.DefaultSelector()
    selector.register(proc.stdout, selectors.EVENT_READ)
    output = bytearray()
    deadline = time.monotonic() + args.timeout

    def until(marker):
        while marker not in output:
            if time.monotonic() >= deadline or proc.poll() is not None:
                raise RuntimeError("QEMU did not produce " + repr(marker) + ": " + output.decode(errors="replace"))
            for key, _ in selector.select(min(0.2, max(0, deadline - time.monotonic()))):
                data = os.read(key.fileobj.fileno(), 4096)
                if data:
                    output.extend(data)
                else:
                    raise RuntimeError("QEMU serial stream closed")

    try:
        until(b"Commands: h help")
        proc.stdin.write(b"f")
        proc.stdin.flush()
        until(b"720")
        proc.stdin.write(b"c")
        proc.stdin.flush()
        until(b"2\r\n")
        proc.stdin.write(b"a12\n30\n")
        proc.stdin.flush()
        until(b"Result\r\n42\r\n")
        proc.stdin.write(b"g48\n18\n")
        proc.stdin.flush()
        until(b"Result\r\n6\r\n")
        proc.stdin.write(b"q")
        proc.stdin.flush()
        until(b"Halting Romeo OS")
        print(json.dumps({"status": "passed", "checks": ["boot", "factorial", "command count", "addition", "gcd", "halt message"],
                          "serial": output.decode(errors="replace")}, indent=2))
    finally:
        selector.close()
        proc.terminate()
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
        if proc.stderr:
            error = proc.stderr.read().decode(errors="replace")
            if error:
                print(error, file=__import__("sys").stderr)


if __name__ == "__main__":
    main()
