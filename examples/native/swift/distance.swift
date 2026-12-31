import Foundation

let data = FileHandle.standardInput.readDataToEndOfFile()
let values = try JSONDecoder().decode([Double].self, from: data)
print(hypot(values[0], values[1]))
