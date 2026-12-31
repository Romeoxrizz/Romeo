"""Discover Python libraries available to a Romeo host application."""
import argparse
import importlib.metadata
import json
import sys


def catalog():
    entries = {}
    for name in getattr(sys, "stdlib_module_names", ()):
        entries[("stdlib", name)] = {"name": name, "kind": "stdlib", "version": sys.version.split()[0]}
    for dist in importlib.metadata.distributions():
        name = dist.metadata.get("Name")
        if name:
            entries[("distribution", name.lower())] = {
                "name": name, "kind": "distribution", "version": dist.version
            }
    return sorted(entries.values(), key=lambda entry: (entry["kind"], entry["name"].lower()))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("query", nargs="?", default="")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    matches = [entry for entry in catalog() if args.query.lower() in entry["name"].lower()]
    if args.json:
        print(json.dumps(matches, indent=2))
    else:
        for entry in matches:
            print(f'{entry["kind"]:12} {entry["name"]} {entry["version"]}')
        print(f"{len(matches)} host entries", file=sys.stderr)


if __name__ == "__main__":
    main()
