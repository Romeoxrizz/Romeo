"""Python reference workloads for tools/bench.mjs. Run with Python 3."""
import json
import platform
import sys
import time


def bench_sum(n):
    total = 0
    for i in range(n):
        total += i % 97
    return total


def bench_fib(n):
    a, b = 0, 1
    for _ in range(n):
        a, b = b, (a + b) % 1000003
    return a


def bench_gcd(n):
    total = 0
    for i in range(1, n + 1):
        a, b = i, 97
        while b:
            a, b = b, a % b
        total += a
    return total


results = []
for name, n, fn in [
    ("sum", 1000000, bench_sum),
    ("fib", 1000000, bench_fib),
    ("gcd", 100000, bench_gcd),
]:
    expected = fn(n)
    for _ in range(4):
        assert fn(n) == expected
    samples = []
    for _ in range(9):
        start = time.perf_counter_ns()
        value = fn(n)
        samples.append((time.perf_counter_ns() - start) / 1_000_000)
        assert value == expected
    results.append({"name": name, "n": n, "result": expected, "pythonMs": sorted(samples)[4]})

report = {"python": platform.python_version(), "implementation": platform.python_implementation(),
          "samples": 9, "warmups": 4, "results": results}
if "--json" in sys.argv:
    print(json.dumps(report, indent=2))
else:
    print("Python", report["python"], report["implementation"])
    for r in results:
        print(f'{r["name"]}: {r["pythonMs"]:.2f} ms')
