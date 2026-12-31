import unittest
from romeo_lang.language_model import encode, decode, next_token_batches, make_transformer


class LanguageModelTests(unittest.TestCase):
    def test_utf8_roundtrip(self):
        self.assertEqual(decode(encode("Hello 🌍")), "Hello 🌍")

    def test_batches(self):
        batches = list(next_token_batches("abcdef", 2, 2))
        self.assertEqual(len(batches), 2)
        for xs, ys in batches:
            self.assertEqual(len(xs), len(ys))
            for x, y in zip(xs, ys):
                self.assertEqual(x[1:], y[:-1])

    def test_invalid_dimensions(self):
        with self.assertRaises(ValueError):
            make_transformer(width=7, heads=4)
