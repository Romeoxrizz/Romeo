# Romeo 2.10 performance preview

The CLI loads compiler components on demand. Version and help commands avoid
loading the compiler. Coding-agent context reads its examples and package
catalog without initializing the compiler. Other commands retain their normal
behavior.

The native integer remainder helper handles every divisor of -1 directly,
including the minimum signed integer case.

Run the timing harnesses from the distribution directory.

    node tools/bench-agent.mjs
    python3 tools/compare-languages.py --romeo-root .

The first measures in-process and CLI latency. The second compares one
prime-count workload using installed language tools. Timings vary with
hardware, runtime warmup and system load.

Paired measurements against 2.9 on this machine found median CLI version
latency of 79.54 ms versus 51.78 ms, AI context latency of 88.85 ms versus
66.18 ms, and type-check command latency of 116.50 ms versus 82.70 ms.
AI verification remained about 106 ms. A paired native prime-count test
measured 17.993 ms versus 17.097 ms. These results are workload-specific.
See the paired JSON reports in benchmarks for the samples and methodology.
