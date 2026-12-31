import 'dart:convert';
import 'dart:io';
import 'dart:math';

void main() {
  final values = (jsonDecode(stdin.readLineSync()!) as List).cast<num>();
  print(sqrt(values[0] * values[0] + values[1] * values[1]));
}
