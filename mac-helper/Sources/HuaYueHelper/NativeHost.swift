import Foundation

enum NativeHost {
    static let name = "com.huayue.translate"
    static let allowedOrigin = "chrome-extension://mbdmafljahihjiniobcpdccfjkodikjm/"
    static let protocolVersion = 1
    static let messageLimit = 256 * 1024

    private struct Request: Decodable {
        let version: Int
        let requestId: String
        let operation: String
        var provider: OfficialProvider?
        var sourceLanguage: String?
        var targetLanguage: String?
        var texts: [String]?
        var deepLPlan: String?
        var model: String?
    }

    private struct Reply: Encodable {
        let version = NativeHost.protocolVersion
        let requestId: String
        let ok: Bool
        var code: String?
        var helperVersion: String?
        var operations: [String]?
        var configured: Bool?
        var translations: [String]?
    }

    private enum FramingError: Error {
        case incompleteFrame, invalidLength, oversizedReply
    }

    static func run(origin: String, input: FileHandle = .standardInput, output: FileHandle = .standardOutput) async -> Int32 {
        guard origin == allowedOrigin else { return 2 }
        var greeted = false
        do {
            while let header = try readExactly(4, from: input) {
                let count = header.enumerated().reduce(0) { value, byte in
                    value | (Int(byte.element) << (byte.offset * 8))
                }
                guard count > 0, count <= messageLimit else { throw FramingError.invalidLength }
                guard let body = try readExactly(count, from: input) else { throw FramingError.incompleteFrame }
                guard let request = try? JSONDecoder().decode(Request.self, from: body),
                      !request.requestId.isEmpty, request.requestId.utf8.count <= 128 else {
                    try write(Reply(requestId: "", ok: false, code: "INVALID_REQUEST"), to: output)
                    continue
                }
                let reply = await handle(request, greeted: &greeted)
                try write(reply, to: output)
            }
            return 0
        } catch {
            return 1
        }
    }

    private static func handle(_ request: Request, greeted: inout Bool) async -> Reply {
        guard request.version == protocolVersion else {
            return Reply(requestId: request.requestId, ok: false, code: "HELPER_VERSION_MISMATCH")
        }
        if request.operation == "hello" {
            greeted = true
            return Reply(
                requestId: request.requestId, ok: true,
                helperVersion: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.1.0",
                operations: ["hello", "openSettings", "credentialStatus", "translate", "testProvider"]
            )
        }
        guard greeted else { return Reply(requestId: request.requestId, ok: false, code: "HANDSHAKE_REQUIRED") }
        if request.operation == "credentialStatus" {
            guard let provider = request.provider else {
                return Reply(requestId: request.requestId, ok: false, code: "INVALID_REQUEST")
            }
            do {
                let configured = try CredentialStore.current().read(provider) != nil
                return Reply(requestId: request.requestId, ok: true, configured: configured)
            } catch {
                return Reply(requestId: request.requestId, ok: false, code: (error as? CredentialError)?.code ?? "KEYCHAIN_FAILED")
            }
        }
        if request.operation == "translate" || request.operation == "testProvider" {
            return await translate(request)
        }
        guard request.operation == "openSettings" else {
            return Reply(requestId: request.requestId, ok: false, code: "UNKNOWN_OPERATION")
        }
        do {
            try SettingsWindow.open()
            return Reply(requestId: request.requestId, ok: true)
        } catch {
            return Reply(requestId: request.requestId, ok: false, code: "SETTINGS_OPEN_FAILED")
        }
    }

    private static func translate(_ request: Request) async -> Reply {
        guard let provider = request.provider else {
            return Reply(requestId: request.requestId, ok: false, code: "INVALID_REQUEST")
        }
        let sample = request.operation == "testProvider"
        let input = OfficialInput(
            provider: provider,
            sourceLanguage: sample ? "en" : request.sourceLanguage ?? "",
            targetLanguage: sample ? "zh" : request.targetLanguage ?? "",
            texts: sample ? ["This sentence checks the translation connection."] : request.texts ?? [],
            model: request.model,
            deepLPlan: request.deepLPlan
        )
        do {
            guard let key = try CredentialStore.current().read(provider) else {
                return Reply(requestId: request.requestId, ok: false, code: "KEY_MISSING")
            }
            let translations = try await OfficialTranslation().translate(input, key: key)
            return Reply(requestId: request.requestId, ok: true, translations: translations)
        } catch {
            let code = (error as? TranslationFailure)?.rawValue ?? (error as? CredentialError)?.code ?? "PROVIDER_UNAVAILABLE"
            return Reply(requestId: request.requestId, ok: false, code: code)
        }
    }

    private static func readExactly(_ count: Int, from input: FileHandle) throws -> Data? {
        var result = Data()
        while result.count < count {
            guard let chunk = try input.read(upToCount: count - result.count), !chunk.isEmpty else {
                if result.isEmpty { return nil }
                throw FramingError.incompleteFrame
            }
            result.append(chunk)
        }
        return result
    }

    private static func write(_ reply: Reply, to output: FileHandle) throws {
        let body = try JSONEncoder().encode(reply)
        guard body.count <= messageLimit else { throw FramingError.oversizedReply }
        var length = UInt32(body.count).littleEndian
        let header = withUnsafeBytes(of: &length) { Data($0) }
        try output.write(contentsOf: header + body)
    }
}
