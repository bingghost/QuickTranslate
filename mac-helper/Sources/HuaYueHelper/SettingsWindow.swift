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
        window.title = "快译本机助手"
        window.center()
        let editor = CredentialEditor()
        window.contentView = editor.view
        let delegate = SettingsDelegate()
        app.delegate = delegate
        window.makeKeyAndOrderFront(nil)
        app.activate()
        withExtendedLifetime((window, editor, delegate)) { app.run() }
    }
}

@MainActor
private final class CredentialEditor: NSObject {
    private let provider = NSPopUpButton()
    private let key = NSSecureTextField()
    private let status = NSTextField(wrappingLabelWithString: "")
    private let save = NSButton(title: "保存密钥", target: nil, action: nil)
    private let remove = NSButton(title: "删除密钥", target: nil, action: nil)
    private var version = 0
    let view = NSView()

    override init() {
        super.init()
        provider.addItems(withTitles: OfficialProvider.allCases.map(\.label))
        provider.setAccessibilityLabel("官方翻译服务")
        provider.target = self
        provider.action = #selector(changedProvider)
        key.placeholderString = "输入新的 API 密钥"
        key.setAccessibilityLabel("API 密钥")
        status.setAccessibilityLabel("钥匙串状态")
        save.target = self
        save.action = #selector(saveCredential)
        remove.target = self
        remove.action = #selector(deleteCredential)
        remove.isEnabled = false
        let actions = NSStackView(views: [save, remove])
        actions.orientation = .horizontal
        actions.spacing = 8
        let contents = NSStackView(views: [
            NSTextField(labelWithString: "官方翻译服务"),
            provider, key, actions, status,
        ])
        contents.orientation = .vertical
        contents.alignment = .leading
        contents.spacing = 12
        contents.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(contents)
        NSLayoutConstraint.activate([
            contents.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 24),
            contents.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -24),
            contents.topAnchor.constraint(equalTo: view.topAnchor, constant: 24),
            key.widthAnchor.constraint(equalTo: contents.widthAnchor),
            status.widthAnchor.constraint(equalTo: contents.widthAnchor),
        ])
        refresh()
    }

    private var selected: OfficialProvider {
        OfficialProvider.allCases[max(0, provider.indexOfSelectedItem)]
    }

    @objc private func changedProvider() {
        key.stringValue = ""
        refresh()
    }

    @objc private func saveCredential() {
        let value = key.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        key.stringValue = ""
        guard isValidAPIKey(value) else {
            status.stringValue = "请输入有效的 API 密钥。"
            return
        }
        let bytes = Data(value.utf8)
        change { store, provider in try store.save(bytes, for: provider) }
    }

    @objc private func deleteCredential() {
        key.stringValue = ""
        change { store, provider in try store.delete(provider) }
    }

    private func change(_ update: @escaping @Sendable (CredentialStore, OfficialProvider) throws -> Void) {
        version += 1
        let operation = version
        let selected = self.selected
        save.isEnabled = false
        remove.isEnabled = false
        status.stringValue = "正在更新钥匙串…"
        Task {
            let error = await Task.detached(priority: .userInitiated) {
                do {
                    try update(CredentialStore.current(), selected)
                    return Optional<String>.none
                } catch {
                    return Self.message(error)
                }
            }.value
            guard operation == version else { return }
            if let error {
                status.stringValue = error
                save.isEnabled = true
            } else {
                refresh()
            }
        }
    }

    private func refresh() {
        version += 1
        let operation = version
        let selected = self.selected
        save.isEnabled = true
        remove.isEnabled = false
        status.stringValue = "正在检查钥匙串…"
        Task {
            let state = await Task.detached(priority: .userInitiated) {
                do {
                    let exists = try CredentialStore.current().read(selected) != nil
                    return (exists, exists ? "密钥已保存在 macOS 钥匙串。" : "尚未配置密钥。")
                } catch {
                    return (false, Self.message(error))
                }
            }.value
            guard operation == version else { return }
            status.stringValue = state.1
            remove.isEnabled = state.0
        }
    }

    nonisolated private static func message(_ error: Error) -> String {
        switch (error as? CredentialError)?.code {
        case "KEYCHAIN_LOCKED": "请先解锁 macOS 钥匙串。"
        case "KEYCHAIN_DENIED": "钥匙串拒绝访问，请在 macOS 中许可本机助手。"
        default: "无法访问 macOS 钥匙串。"
        }
    }
}

private func isValidAPIKey(_ value: String) -> Bool {
    !value.isEmpty && value.utf8.count <= 4_096 && !value.contains(where: \.isWhitespace)
}

@MainActor
private final class SettingsDelegate: NSObject, NSApplicationDelegate {
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}
