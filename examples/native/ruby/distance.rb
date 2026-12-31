require 'json'
values = JSON.parse(STDIN.readline)
puts Math.hypot(values[0], values[1])
