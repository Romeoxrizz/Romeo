using System.Text.Json;

var values = JsonSerializer.Deserialize<double[]>(Console.ReadLine() ?? "[]");
if (values is null || values.Length != 2) return 1;
Console.WriteLine(JsonSerializer.Serialize(Math.Sqrt(values[0] * values[0] + values[1] * values[1])));
return 0;
