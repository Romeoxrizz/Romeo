local line = io.read("*l")
local values = {}
for number in line:gmatch("[-%d%.eE+]+") do
    values[#values + 1] = tonumber(number)
end
print(math.sqrt(values[1] * values[1] + values[2] * values[2]))
