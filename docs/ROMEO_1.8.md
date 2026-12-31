# Romeo 1.8

Romeo supports a pipeline expression that passes its value as the first
argument of the next function.

    def double(x: i32) -> i32:
        x * 2

    def add(x: i32, y: i32) -> i32:
        x + y

    def main() needs Stdio:
        print(5 |> double |> add(3))

The compiler lowers the pipeline to normal function calls. The test suite
checks that the generated Wasm matches the equivalent nested calls.

The WebAssembly emitter also folds pure constant arithmetic using addition,
subtraction and multiplication. Division and remainder retain runtime
behavior. Run `npm run bench:fold` to compare generated sizes and local
execution times. Runtime engines may already optimize these expressions,
so a speedup is not guaranteed.

Application starters and their limitations are listed in
[Application discovery](APPLICATION_DISCOVERY.md).
