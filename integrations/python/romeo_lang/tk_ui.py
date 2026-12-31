"""Desktop widgets backed by the Romeo application contract."""
from . import Session


class DesktopModel:
    """Keep UI state separate from the Tk event loop."""

    def __init__(self, session):
        self.session = session
        self.title = session.call("app_title")
        self.state = session.call("app_initial") if "app_initial" in session.functions else 0
        count = session.call("app_button_count") if "app_button_count" in session.functions else 1
        self.buttons = [
            session.call("app_button_label", i) if "app_button_label" in session.functions else "Continue"
            for i in range(count)
        ]

    def label(self):
        return self.session.call("app_label", self.state)

    def action(self, index):
        self.state = self.session.call("app_action", self.state, index)

    def input(self, value):
        self.state = self.session.call("app_input", self.state, value)


def run_desktop(source):
    import tkinter as tk
    from tkinter import ttk

    with Session.from_file(source) as session:
        model = DesktopModel(session)
        root = tk.Tk()
        root.title(model.title)
        label = ttk.Label(root, text=model.label())
        label.pack(padx=24, pady=16)

        def action(index):
            model.action(index)
            label.configure(text=model.label())

        for i, title in enumerate(model.buttons):
            ttk.Button(root, text=title, command=lambda i=i: action(i)).pack(
                fill="x", padx=24, pady=3)
        if "app_input" in session.functions:
            title = session.call("app_input_label") if "app_input_label" in session.functions else "Input"
            ttk.Label(root, text=title).pack(padx=24, pady=3)
            field = ttk.Entry(root)
            field.pack(fill="x", padx=24, pady=3)
            def submit():
                model.input(field.get())
                label.configure(text=model.label())
            ttk.Button(root, text="Apply", command=submit).pack(fill="x", padx=24, pady=3)
        root.mainloop()
