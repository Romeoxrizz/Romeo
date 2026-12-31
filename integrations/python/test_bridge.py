import unittest
from romeo_lang import Session


class BridgeTests(unittest.TestCase):
    def test_values(self):
        source = """
fn add(a: i32, b: i32) -> i32 { a + b }
fn invert(a: bool) -> bool { !a }
fn greet(a: str) -> str { "Hello, " + a }
fn reverse(a: [f64; 2]) -> [f64; 2] { [a[1], a[0]] }
fn say() needs { Stdio } { print(42) }
"""
        with Session(source) as program:
            self.assertEqual(program.call("add", 3, 4), 7)
            self.assertEqual(program.call_many("add", [[1, 2], [3, 4]]), [3, 7])
            self.assertFalse(program.call("invert", True))
            self.assertEqual(program.call("greet", "世界"), "Hello, 世界")
            self.assertEqual(program.call("reverse", [1.0, 2.0]), [2.0, 1.0])
            self.assertIsNone(program.call("say"))
            self.assertEqual(program.last_output, ["42"])
            with self.assertRaises(RuntimeError):
                program.call("add", "wrong", 2)

    def test_compile_error(self):
        with self.assertRaises(RuntimeError):
            Session("fn bad( {")


if __name__ == "__main__":
    unittest.main()
