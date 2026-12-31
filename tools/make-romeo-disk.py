"""Create a new, empty ROM3 disk image. Never overwrite an existing file."""
import argparse
import struct


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output")
    args = parser.parse_args()
    header = bytearray(512)
    struct.pack_into("<II", header, 0, 0x334D4F52, 1)
    with open(args.output, "xb") as stream:
        stream.write(header)
        stream.truncate(1024 * 1024)
    print("Created", args.output)


if __name__ == "__main__":
    main()
