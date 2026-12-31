"""Compare a fixed integer prime-count workload across installed language runtimes."""
import argparse
import json
import os
from pathlib import Path
import platform
import shutil
import statistics
import subprocess
import tempfile
import time

LIMIT = 50000
SAMPLES = 5

ROMEO = """fn count_primes(limit: i32) -> i32 {
  let count = 0
  let n = 2
  while n <= limit {
    let d = 2
    let prime = true
    while d * d <= n {
      if n % d == 0 {
        prime = false
        break
      }
      d += 1
    }
    if prime { count += 1 }
    n += 1
  }
  return count
}
fn main() -> i32 { return 0 }
"""
C_BODY = """
int count_primes(int limit) {
  int count = 0;
  for (int n = 2; n <= limit; ++n) {
    int d = 2, prime = 1;
    while (d*d <= n) {
      if (n % d == 0) { prime = 0; break; }
      ++d;
    }
    if (prime) ++count;
  }
  return count;
}
"""
C_DRIVER = """
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
static long long ns(void) {
  struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t);
  return (long long)t.tv_sec * 1000000000LL + t.tv_nsec;
}
int main(int argc, char **argv) {
  int limit = atoi(argv[1]), result = 0;
  int (*volatile call)(int) = FUNCTION;
  for (int i = 0; i < 2; ++i) result = call(limit);
  for (int i = 0; i < SAMPLES; ++i) {
    long long start = ns(); result = call(limit);
    printf("%d %lld\\n", result, ns() - start);
  }
  return 0;
}
"""
PY = """import sys, time
def count_primes(limit):
    count = 0
    n = 2
    while n <= limit:
        d = 2
        prime = True
        while d*d <= n:
            if n % d == 0:
                prime = False
                break
            d += 1
        if prime:
            count += 1
        n += 1
    return count
limit = int(sys.argv[1])
for _ in range(2):
    count_primes(limit)
for _ in range(5):
    start = time.perf_counter_ns()
    result = count_primes(limit)
    print(result, time.perf_counter_ns() - start)
"""
JS_BODY = """
function countPrimes(limit) {
  let count=0, n=2;
  while(n<=limit) {
    let d=2, prime=true;
    while(d*d<=n) {
      if(n%d===0) { prime=false; break; }
      d++;
    }
    if(prime) count++;
    n++;
  }
  return count;
}
"""
JS_DRIVER = """
const limit=Number(process.argv[2]);
for(let i=0;i<2;i++) countPrimes(limit);
for(let i=0;i<5;i++) {
  const start=process.hrtime.bigint(), result=countPrimes(limit);
  console.log(result, String(process.hrtime.bigint()-start));
}
"""
RUST = """
use std::time::Instant;
use std::hint::black_box;
fn count_primes(limit:i32)->i32 {
  let mut count=0;
  for n in 2..=limit {
    let mut d=2;
    let mut prime=true;
    while d*d<=n {
      if n%d==0 { prime=false; break; }
      d+=1;
    }
    if prime { count+=1; }
  }
  count
}
fn main() {
  let limit:i32=std::env::args().nth(1).unwrap().parse().unwrap();
  for _ in 0..2 { black_box(count_primes(black_box(limit))); }
  for _ in 0..5 {
    let start=Instant::now();
    let result=black_box(count_primes(black_box(limit)));
    println!("{} {}",result,start.elapsed().as_nanos());
  }
}
"""
GO = """
package main
import ("fmt"; "os"; "strconv"; "time")
var sink int
func countPrimes(limit int) int {
  count:=0
  for n:=2;n<=limit;n++ {
    d,prime:=2,true
    for d*d<=n {
      if n%d==0 { prime=false; break }
      d++
    }
    if prime { count++ }
  }
  return count
}
func main() {
  limit,_:=strconv.Atoi(os.Args[1])
  for i:=0;i<2;i++ { sink=countPrimes(limit) }
  for i:=0;i<5;i++ {
    start:=time.Now(); sink=countPrimes(limit)
    elapsed:=time.Since(start).Nanoseconds()
    fmt.Println(sink,elapsed)
  }
}
"""
LUA = """
local function count_primes(limit)
  local count=0
  for n=2,limit do
    local d,prime=2,true
    while d*d<=n do
      if n%d==0 then prime=false; break end
      d=d+1
    end
    if prime then count=count+1 end
  end
  return count
end
local limit=tonumber(arg[1])
for i=1,2 do count_primes(limit) end
for i=1,5 do
  local start=os.clock()
  local result=count_primes(limit)
  print(result, math.floor((os.clock()-start)*1000000000))
end
"""

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--romeo-root", type=Path, required=True)
    args = p.parse_args()
    root = args.romeo_root.resolve()
    env = os.environ.copy()
    env.update(GOTOOLCHAIN="local", GOPROXY="off", GOSUMDB="off", GO111MODULE="off")
    rows, skipped = [], []
    def run(cmd, cwd):
        return subprocess.run([str(c) for c in cmd], cwd=cwd, env=env, text=True,
                              capture_output=True, check=True)
    def available(name):
        return shutil.which(name) is not None
    def record(name, cmd, cwd, build_ms=0, clock="wall"):
        result = run([*cmd, str(LIMIT)], cwd).stdout
        pairs = [line.split() for line in result.strip().splitlines()]
        if len(pairs) != SAMPLES or any(int(a) != 5133 for a,b in pairs):
            raise ValueError(name + " returned unexpected results: " + result)
        times = [int(b)/1e6 for a,b in pairs]
        rows.append(dict(language=name, median_ms=round(statistics.median(times), 3),
                         samples_ms=[round(t, 3) for t in times], build_ms=round(build_ms, 1),
                         clock=clock, result=5133))
    def build(cmd, cwd):
        start = time.perf_counter()
        run(cmd, cwd)
        return (time.perf_counter()-start)*1000
    with tempfile.TemporaryDirectory(prefix="romeo-language-bench-") as temp:
        d = Path(temp)
        def put(name, source):
            (d/name).write_text(source)
        put("main.romeo", ROMEO)
        put("bench.c", "#define _POSIX_C_SOURCE 200809L\n" + C_BODY +
            C_DRIVER.replace("FUNCTION", "count_primes").replace("SAMPLES", str(SAMPLES)))
        put("bench.cpp", "#define _POSIX_C_SOURCE 200809L\n" + C_BODY +
            C_DRIVER.replace("FUNCTION", "count_primes").replace("SAMPLES", str(SAMPLES)))
        put("bench.py", PY)
        put("bench.js", JS_BODY + JS_DRIVER)
        put("bench.rs", RUST)
        put("bench.go", GO)
        put("bench.lua", LUA)
        for name, tool, command, exe in [
            ("C", "cc", ["cc","-O3","-std=c11","bench.c","-o","c-bin"], "c-bin"),
            ("C++", "c++", ["c++","-O3","-std=c++17","bench.cpp","-o","cpp-bin"], "cpp-bin"),
            ("Rust", "rustc", ["rustc","-O","bench.rs","-o","rust-bin"], "rust-bin"),
            ("Go", "go", ["go","build","-o","go-bin","bench.go"], "go-bin"),
        ]:
            if available(tool):
                elapsed=build(command,d)
                record(name,["./"+exe],d,elapsed)
            else:
                skipped.append(name)
        record("Python",["python3","bench.py"],d)
        if available("node"):
            record("JavaScript (Node)",["node","bench.js"],d)
        else:
            skipped.append("JavaScript (Node)")
        if available("lua"):
            record("Lua",["lua","bench.lua"],d,clock="CPU time (os.clock)")
        else:
            skipped.append("Lua")
        if available("node") and available("cc"):
            # The Romeo compiler emits C and Wasm using the same source.
            put("prepare.mjs", """
import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const root=pathToFileURL(process.argv[2]+'/');
const {emitC}=await import(new URL('src/native-c.js',root));
const {compile}=await import(new URL('src/pipeline.js',root));
const source=readFileSync('main.romeo','utf8');
let c=emitC(source);
const entry='int main(void) { return rf_main(); }';
if(!c.includes(entry)) throw Error('entry missing');
const driver=DRIVER.replace('FUNCTION','rf_count_primes');
writeFileSync('romeo.c','#define _POSIX_C_SOURCE 200809L\\n'+c.replace(entry,driver));
const wasm=compile(source);
if(!wasm.ok) throw Error('compile failed');
writeFileSync('module.wasm',wasm.wasm);
""".replace("DRIVER", json.dumps(C_DRIVER.replace("SAMPLES", str(SAMPLES)))))
            elapsed=build(["node","prepare.mjs",str(root)],d)
            elapsed+=build(["cc","-O3","-std=c11","romeo.c","-lm","-o","romeo-bin"],d)
            record("Romeo native (C backend)",["./romeo-bin"],d,elapsed)
            put("wasm.mjs", """
import {readFileSync} from 'node:fs';
const {instance}=await WebAssembly.instantiate(readFileSync('module.wasm'),{env:{
 print_i32(){},print_f64(){},print_bool(){},print_str(){},i32_to_str(){},f64_to_str(){},
 bool_to_str(){},out_of_bounds(){},str_cmp(){},str_contains(){},str_starts_with(){},
 str_ends_with(){},str_index_of(){},str_slice(){},host_call(){}
}});
const limit=Number(process.argv[2]), fn=instance.exports.count_primes;
for(let i=0;i<2;i++) fn(limit);
for(let i=0;i<5;i++) {
 const start=process.hrtime.bigint(), result=fn(limit);
 console.log(result,String(process.hrtime.bigint()-start));
}
""")
            record("Romeo Wasm (Node)",["node","wasm.mjs"],d,elapsed)
        else:
            skipped.append("Romeo")
    print(json.dumps(dict(workload="Count primes up to 50000 by trial division", expected=5133,
        warmup=2, samples=SAMPLES, platform=platform.platform(), machine=platform.machine(),
        methodology="Warm execution only, one process per language. Build times exclude execution. "
                    "Romeo build time includes shared C/Wasm preparation and native compilation. "
                    "Lua uses CPU time. Results are workload-specific.", results=rows, skipped=skipped), indent=2))

if __name__ == "__main__":
    main()
