import Foundation
import Testing
@testable import HuaYueHelper

struct ClaudeTests {
    private let sample = OfficialInput(
        provider: .claude, sourceLanguage: "en", targetLanguage: "zh",
        texts: ["Book", "Browser"], model: "claude-sonnet-4-6"
    )

    private func reply(reason: String = "end_turn", output: String) throws -> Data {
        try JSONSerialization.data(withJSONObject: [
            "stop_reason": reason, "content": [["type": "text", "text": output]],
        ])
    }

    @Test func messagesRequestAndStructuredResponse() async throws {
        let data = try reply(output: #"{"translations":[{"id":1,"text":"浏览器"},{"id":0,"text":"书"}]}"#)
        let client = OfficialTranslation { request in
            #expect(request.url?.absoluteString == "https://api.anthropic.com/v1/messages")
            #expect(request.value(forHTTPHeaderField: "x-api-key")?.isEmpty == false)
            #expect(request.value(forHTTPHeaderField: "anthropic-version") == "2023-06-01")
            let raw = try #require(request.httpBody)
            let body = try #require(JSONSerialization.jsonObject(with: raw) as? [String: Any])
            #expect(body["model"] as? String == "claude-sonnet-4-6")
            #expect(body["max_tokens"] as? Int == 1_024)
            let config = body["output_config"] as? [String: Any]
            #expect((config?["format"] as? [String: Any])?["type"] as? String == "json_schema")
            return (data, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        #expect(try await client.translate(sample, key: Data(UUID().uuidString.utf8)) == ["书", "浏览器"])
    }

    @Test func distinguishesTruncationFromInvalidOutput() throws {
        let truncated = try reply(reason: "max_tokens", output: "{")
        #expect(throws: TranslationFailure.truncated) { try ClaudeRequest.decode(truncated, count: 2) }
        let broken = try reply(output: #"{"translations":[{"id":0,"text":"书"}]}"#)
        #expect(throws: TranslationFailure.invalidResponse) { try ClaudeRequest.decode(broken, count: 2) }
        let refused = try reply(reason: "refusal", output: "refused")
        #expect(throws: TranslationFailure.invalidResponse) { try ClaudeRequest.decode(refused, count: 2) }
    }

    @Test(arguments: [401, 403, 404, 429, 529])
    func recognizesServiceErrors(status: Int) async {
        let expected: [Int: TranslationFailure] = [401: .authFailed, 403: .authFailed, 404: .invalidModel, 429: .rateLimited, 529: .unavailable]
        let client = OfficialTranslation { request in
            (Data(), HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!)
        }
        await #expect(throws: expected[status]!) {
            try await client.translate(sample, key: Data(UUID().uuidString.utf8))
        }
    }
}
