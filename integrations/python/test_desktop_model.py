from pathlib import Path
import unittest
from romeo_lang import Session
from romeo_lang.tk_ui import DesktopModel

class DesktopModelTest(unittest.TestCase):
    def test_counter(self):
        source = Path(__file__).resolve().parents[2] / "examples" / "counter_app.romeo"
        with Session.from_file(source) as session:
            model = DesktopModel(session)
            self.assertEqual(model.label(), "Count: 0")
            model.action(1)
            self.assertEqual(model.label(), "Count: 1")

if __name__ == "__main__":
    unittest.main()
