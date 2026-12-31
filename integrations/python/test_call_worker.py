import unittest
from romeo_lang.call_worker import execute


class PythonCallTests(unittest.TestCase):
    def test_sequence_with_refs_and_kwargs(self):
        result = execute({"steps": [
            {"module": "builtins", "call": "sorted", "args": [[1, 3, 2]], "kwargs": {"reverse": True}, "id": "sorted"},
            {"module": "statistics", "call": "mean", "args": [{"$ref": "sorted"}], "id": "mean"},
        ], "return": "mean"})
        self.assertEqual(result, 2)

    def test_object_method(self):
        result = execute({"steps": [
            {"module": "collections", "call": "Counter", "args": [["a", "a", "b"]], "id": "c"},
            {"target": "c", "call": "most_common", "args": [1]}
        ]})
        self.assertEqual(result, [("a", 2)])
