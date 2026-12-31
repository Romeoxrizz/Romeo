package main

import (
	"bufio"
	"fmt"
	"os"
	"time"
)

func run(name string, n int) int64 {
	var total int64
	switch name {
	case "sum":
		for i := 0; i < n; i++ { total += int64(i % 97) }
	case "fib":
		a, b := int64(0), int64(1)
		for i := 0; i < n; i++ { next := (a + b) % 1000003; a, b = b, next }
		return a
	case "gcd":
		for i := 1; i <= n; i++ { a, b := i, 97; for b != 0 { next := a % b; a, b = b, next }; total += int64(a) }
	default:
		return -1
	}
	return total
}

func main() {
	scanner := bufio.NewScanner(os.Stdin)
	out := bufio.NewWriter(os.Stdout)
	defer out.Flush()
	for scanner.Scan() {
		var name string
		var n int
		if _, err := fmt.Sscanf(scanner.Text(), "%s %d", &name, &n); err != nil { continue }
		start := time.Now()
		value := run(name, n)
		fmt.Fprintf(out, "%d %.9f\n", value, float64(time.Since(start).Nanoseconds())/1e6)
		out.Flush()
	}
}
