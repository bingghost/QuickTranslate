import Darwin

if let operation = CommandLine.arguments.dropFirst().first {
    if operation == "--settings" {
        SettingsWindow.run()
    } else {
        exit(NativeHost.run(origin: operation))
    }
} else {
    print(Bootstrap.versionText())
}
