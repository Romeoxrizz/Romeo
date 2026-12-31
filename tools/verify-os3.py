"""Exercise Romeo OS 3.0 services and disk persistence in QEMU."""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import selectors
import socket
import struct
import subprocess
import tempfile
import time


@contextmanager
def boot(image, disk, monitor):
    source = ["-cdrom" if image.suffix == ".iso" else "-kernel", str(image)]
    p = subprocess.Popen(["qemu-system-x86_64", *source, "-drive",
        f"file={disk},format=raw,if=ide,index=0", "-display", "none", "-serial", "stdio",
        "-monitor", f"unix:{monitor},server=on,wait=off", "-no-reboot", "-no-shutdown"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    sel = selectors.DefaultSelector()
    sel.register(p.stdout, selectors.EVENT_READ)
    output = bytearray()
    cursor = 0

    def until(marker, timeout=15):
        nonlocal cursor
        end = time.monotonic() + timeout
        while True:
            index = output.find(marker, cursor)
            if index >= 0:
                cursor = index + len(marker)
                return
            if p.poll() is not None or time.monotonic() > end:
                raise RuntimeError(f"Missing {marker!r}: {output.decode(errors='replace')}")
            for key, _ in sel.select(0.1):
                data = os.read(key.fileobj.fileno(), 4096)
                if not data:
                    raise RuntimeError("QEMU serial stream closed")
                output.extend(data)

    def send(data):
        p.stdin.write(data)
        p.stdin.flush()

    try:
        yield until, send, output
    finally:
        sel.close()
        p.terminate()
        try:
            p.wait(timeout=3)
        except subprocess.TimeoutExpired:
            p.kill()
            p.wait()
        error = p.stderr.read().decode(errors="replace")
        if error and p.returncode not in (-15, 0):
            print(error, file=__import__("sys").stderr)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("image", type=Path)
    parser.add_argument("--screenshot", type=Path)
    args = parser.parse_args()
    image = args.image.resolve()
    with tempfile.TemporaryDirectory(prefix="romeo-os3-") as tmp:
        disk = Path(tmp) / "disk.img"
        with disk.open("xb") as f:
            f.write(struct.pack("<II", 0x334D4F52, 1))
            f.truncate(1024 * 1024)
        monitor = Path(tmp) / "monitor.sock"
        with boot(image, disk, monitor) as (until, send, output):
            until(b"Disk mounted")
            with socket.socket(socket.AF_UNIX) as s:
                s.connect(str(monitor))
                s.sendall(b"sendkey h\n")
            until(b"h help, f factorial")
            send(b"m")
            until(b"Memory result\r\n42\r\n")
            send(b"y")
            until(b"Virtual page result\r\n77\r\n")
            send(b"t")
            until(b"Task handles\r\n")
            time.sleep(0.5)
            send(b"j")
            until(b"Task 1 status and result\r\n2\r\n50005000\r\n")
            until(b"Task 2 status and result\r\n2\r\n100010000\r\n")
            send(b"i3\n")
            until(b"Neuron result\r\n7\r\n")
            send(b"n1\n2\n")
            until(b"Network result\r\n28\r\n")
            send(b"b")
            until(b"Model file created")
            send(b"z")
            until(b"Opening desktop")
            time.sleep(0.5)
            if args.screenshot:
                with socket.socket(socket.AF_UNIX) as s:
                    s.connect(str(monitor))
                    s.sendall(("screendump " + str(args.screenshot.resolve()) + "\n").encode())
                for _ in range(50):
                    if args.screenshot.exists() and args.screenshot.stat().st_size > 1000:
                        break
                    time.sleep(0.1)
                else:
                    raise RuntimeError("Desktop screenshot was not produced")
            send(b"q")
            until(b"Desktop closed")
            send(b"w")
            until(b"File name")
            send(b"demo\n")
            until(b"Value")
            send(b"42\n")
            until(b"File updated")
            send(b"p")
            until(b"Disk saved")
            send(b"q")
            until(b"Halting Romeo OS")
        monitor.unlink(missing_ok=True)
        with boot(image, disk, monitor) as (until, send, output):
            until(b"Disk mounted")
            send(b"r")
            until(b"File name")
            send(b"demo\n")
            until(b"Value\r\n42\r\n")
            send(b"q")
            until(b"Halting Romeo OS")
    print(json.dumps({"status": "passed", "checks": ["ISO/kernel boot", "PS/2 keyboard",
          "memory allocation", "virtual pages", "cooperative tasks", "integer neuron", "neural network", "graphical desktop", "file write",
          "disk sync", "file survives reboot"]}, indent=2))


if __name__ == "__main__":
    main()
