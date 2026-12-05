import Darwin
import Foundation
#if DEBUG
import CryptoKit
#endif

if let operation = CommandLine.arguments.dropFirst().first {
    #if DEBUG
    if operation == "--create-test-keychain", let path = CommandLine.arguments.dropFirst(2).first {
        do {
            try CredentialStore.createTestChain(path: path)
            exit(0)
        } catch {
            exit(1)
        }
    }
    if operation == "--test-credential-digest",
       ProcessInfo.processInfo.environment["HUAYUE_TEST_KEYCHAIN"] != nil,
       let name = CommandLine.arguments.dropFirst(2).first,
       let provider = OfficialProvider(rawValue: name) {
        do {
            guard let value = try CredentialStore.current().read(provider) else { exit(3) }
            print(SHA256.hash(data: value).map { String(format: "%02x", $0) }.joined())
            exit(0)
        } catch {
            exit(1)
        }
    }
    #endif
    if operation == "--settings" {
        SettingsWindow.run()
    } else {
        exit(await NativeHost.run(origin: operation))
    }
} else if Bundle.main.bundleURL.pathExtension == "app" {
    SettingsWindow.run()
} else {
    print(Bootstrap.versionText())
}
