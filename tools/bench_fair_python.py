"""Persistent Python worker for tools/bench-fair.mjs; input/output are JSON lines."""
import json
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
        next_value = (a + b) % 1000003
        a, b = b, next_value
    return a


def bench_gcd(n):
    total = 0
    for i in range(1, n + 1):
        a, b = i, 97
        while b:
            next_value = a % b
            a, b = b, next_value
        total += a
    return total


WORKLOADS = {"sum": bench_sum, "fib": bench_fib, "gcd": bench_gcd}
for line in sys.stdin:
    try:
        request = json.loads(line)
        fn = WORKLOADS[request["name"]]
        n = request["iterations"]
        start = time.perf_counter_ns()
        value = fn(n)
        elapsed_ms = (time.perf_counter_ns() - start) / 1_000_000
        print(json.dumps({"name": request["name"], "iterations": n, "value": value, "ms": elapsed_ms}), flush=True)
    except Exception as error:  # keep protocol failures structured for the parent
        print(json.dumps({"error": str(error)}), flush=True)
