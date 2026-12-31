package main

import (
    "encoding/json"
    "fmt"
    "math"
    "os"
)

func main() {
    var values []float64
    if err := json.NewDecoder(os.Stdin).Decode(&values); err != nil || len(values) != 2 {
        os.Exit(1)
    }
    fmt.Println(math.Hypot(values[0], values[1]))
}
