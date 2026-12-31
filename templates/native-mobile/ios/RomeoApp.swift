import SwiftUI
import WebKit

struct Snapshot {
    var title = "Romeo"
    var label = ""
    var buttons: [String] = []
    var input: String?
}

final class RomeoModel: ObservableObject {
    @Published var snapshot = Snapshot()
    weak var runtime: WKWebView?
    func action(_ index: Int) {
        runtime?.evaluateJavaScript("romeoAction(\(index))", completionHandler: nil)
    }
    func input(_ text: String) {
        guard let data = try? JSONSerialization.data(withJSONObject: [text]),
              let array = String(data: data, encoding: .utf8) else { return }
        runtime?.evaluateJavaScript("romeoInput(\(array)[0])", completionHandler: nil)
    }
}

struct RuntimeView: UIViewRepresentable {
    @ObservedObject var model: RomeoModel
    final class Coordinator: NSObject, WKScriptMessageHandler {
        let model: RomeoModel
        init(_ model: RomeoModel) { self.model = model }
        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let body = message.body as? [String: Any] else { return }
            model.snapshot = Snapshot(title: body["title"] as? String ?? "",
                label: body["label"] as? String ?? "",
                buttons: body["buttons"] as? [String] ?? [],
                input: body["input"] as? String)
        }
    }
    func makeCoordinator() -> Coordinator { Coordinator(model) }
    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.userContentController.add(context.coordinator, name: "romeo")
        let web = WKWebView(frame: .zero, configuration: config)
        model.runtime = web
        if let page = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "Resources") {
            web.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
        }
        return web
    }
    func updateUIView(_ view: WKWebView, context: Context) {}
    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        view.configuration.userContentController.removeScriptMessageHandler(forName: "romeo")
    }
}

struct ContentView: View {
    @StateObject private var model = RomeoModel()
    @State private var input = ""
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(model.snapshot.title).font(.largeTitle)
            Text(model.snapshot.label)
            ForEach(model.snapshot.buttons.indices, id: \.self) { i in
                Button(model.snapshot.buttons[i]) { model.action(i) }
            }
            if let label = model.snapshot.input {
                TextField(label, text: $input).textFieldStyle(.roundedBorder)
                Button("Submit") { model.input(input) }
            }
            RuntimeView(model: model).frame(width: 1, height: 1).opacity(0.01)
            Spacer()
        }.padding()
    }
}

@main
struct RomeoApp: App {
    var body: some Scene {
        WindowGroup { ContentView() }
    }
}
