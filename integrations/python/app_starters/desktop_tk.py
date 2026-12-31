from pathlib import Path
from romeo_lang.tk_ui import run_desktop

source = Path(__file__).resolve().parents[3] / "examples" / "counter_app.romeo"
run_desktop(source)
