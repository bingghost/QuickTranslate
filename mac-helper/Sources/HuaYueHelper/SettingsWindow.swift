import AppKit

@MainActor
enum SettingsWindow {
    nonisolated static func open() throws {
        let process = Process()
        process.executableURL = Bundle.main.executableURL ?? URL(fileURLWithPath: CommandLine.arguments[0])
        process.arguments = ["--settings"]
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        try process.run()
    }

    static func run() {
        let app = NSApplication.shared
        app.setActivationPolicy(.regular)
        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 440, height: 240),
            styleMask: [.titled, .closable, .miniaturizable],
            backing: .buffered,
            defer: false
        )
        window.title = "划阅本机助手"
        window.center()
        let description = NSTextField(wrappingLabelWithString: "DeepL、OpenAI 和 Claude 的 API 密钥由本机助手管理。")
        description.translatesAutoresizingMaskIntoConstraints = false
        if let content = window.contentView {
            content.addSubview(description)
            NSLayoutConstraint.activate([
                description.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 24),
                description.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -24),
                description.topAnchor.constraint(equalTo: content.topAnchor, constant: 28),
            ])
        }
        let delegate = SettingsDelegate()
        app.delegate = delegate
        window.makeKeyAndOrderFront(nil)
        app.activate()
        withExtendedLifetime((window, delegate)) { app.run() }
    }
}

@MainActor
private final class SettingsDelegate: NSObject, NSApplicationDelegate {
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}
