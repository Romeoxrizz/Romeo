line = strip(readline())
values = parse.(Float64, strip.(split(strip(line, ['[', ']']), ',')))
println(hypot(values[1], values[2]))
