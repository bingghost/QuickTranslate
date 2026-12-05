import Foundation

enum TranslationFailure: String, Error, Sendable {
    case invalidRequest = "INVALID_REQUEST"
    case unsupportedLanguage = "UNSUPPORTED_LANGUAGE"
    case inputTooLarge = "INPUT_TOO_LARGE"
    case authFailed = "AUTH_FAILED"
    case quotaExceeded = "QUOTA_EXCEEDED"
    case rateLimited = "RATE_LIMITED"
    case invalidResponse = "INVALID_RESPONSE"
    case truncated = "TRUNCATED_RESPONSE"
    case invalidModel = "INVALID_MODEL"
    case unavailable = "PROVIDER_UNAVAILABLE"
    case timeout = "TIMEOUT"
    case network = "NETWORK"
}

struct OfficialInput: Sendable {
    let provider: OfficialProvider
    let sourceLanguage: String
    let targetLanguage: String
    let texts: [String]
    var model: String?
    var deepLPlan: String?
}

typealias OfficialTransport = @Sendable (URLRequest) async throws -> (Data, HTTPURLResponse)

struct OfficialTranslation {
    var transport: OfficialTransport = OfficialTranslation.send

    func translate(_ input: OfficialInput, key: Data) async throws -> [String] {
        guard !input.texts.isEmpty, input.texts.count <= 32,
              input.texts.allSatisfy({ !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && $0.utf8.count <= 16_000 }),
              let credential = String(data: key, encoding: .utf8),
              !credential.isEmpty, !credential.contains(where: \.isWhitespace) else {
            throw TranslationFailure.invalidRequest
        }
        switch input.provider {
        case .deepl:
            let request = try DeepLRequest.make(input, credential: credential)
            let body = try await perform(request, provider: input.provider)
            return try DeepLRequest.decode(body, count: input.texts.count)
        case .openai:
            let request = try OpenAIRequest.make(input, credential: credential)
            let body = try await perform(request, provider: input.provider)
            return try OpenAIRequest.decode(body, count: input.texts.count)
        case .claude:
            let request = try ClaudeRequest.make(input, credential: credential)
            let body = try await perform(request, provider: input.provider)
            return try ClaudeRequest.decode(body, count: input.texts.count)
        }
    }

    private func perform(_ request: URLRequest, provider: OfficialProvider) async throws -> Data {
        let data: Data
        let response: HTTPURLResponse
        do {
            (data, response) = try await transport(request)
        } catch let error as URLError {
            throw error.code == .timedOut ? TranslationFailure.timeout : TranslationFailure.network
        }
        if provider == .openai && [400, 404, 429].contains(response.statusCode) {
            let decoded = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            let error = decoded?["error"] as? [String: Any]
            let code = error?["code"] as? String
            if code == "insufficient_quota" { throw TranslationFailure.quotaExceeded }
            if response.statusCode == 404 || code == "model_not_found" { throw TranslationFailure.invalidModel }
        }
        if provider == .claude && response.statusCode == 404 { throw TranslationFailure.invalidModel }
        switch response.statusCode {
        case 200..<300:
            guard data.count <= 256 * 1024 else { throw TranslationFailure.invalidResponse }
            return data
        case 401, 403: throw TranslationFailure.authFailed
        case 402, 456: throw TranslationFailure.quotaExceeded
        case 413: throw TranslationFailure.inputTooLarge
        case 429: throw TranslationFailure.rateLimited
        case 500..<600, 300..<400: throw TranslationFailure.unavailable
        default: throw TranslationFailure.invalidRequest
        }
    }

    private static func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.urlCache = nil
        configuration.timeoutIntervalForRequest = 20
        configuration.timeoutIntervalForResource = 25
        let session = URLSession(configuration: configuration, delegate: DirectConnection(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let (body, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw TranslationFailure.invalidResponse }
        return (body, http)
    }
}

private final class DirectConnection: NSObject, URLSessionTaskDelegate, Sendable {
    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping @Sendable (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }
}
