import Foundation
import Testing
@testable import HuaYueHelper

struct OpenAITests {
    private let sample = OfficialInput(
        provider: .openai, sourceLanguage: "en", targetLanguage: "zh",
        texts: ["Book", "Browser"], model: "gpt-4.1-mini"
    )

    private func reply(status: String = "completed", text: String) throws -> Data {
        try JSONSerialization.data(withJSONObject: [
            "status": status,
            "output": [["type": "message", "role": "assistant", "content": [["type": "output_text", "text": text]]]],
        ])
    }

    @Test func responsesRequestAndOrder() async throws {
        let data = try reply(text: #"{"translations":[{"id":1,"text":"浏览器"},{"id":0,"text":"书"}]}"#)
        let client = OfficialTranslation { request in
            #expect(request.url?.absoluteString == "https://api.openai.com/v1/responses")
            #expect(request.value(forHTTPHeaderField: "Authorization")?.hasPrefix("Bearer ") == true)
            let raw = try #require(request.httpBody)
            let body = try #require(JSONSerialization.jsonObject(with: raw) as? [String: Any])
            #expect(body["model"] as? String == "gpt-4.1-mini")
            #expect(body["store"] as? Bool == false)
            #expect(body["tools"] == nil)
            let format = (body["text"] as? [String: Any])?["format"] as? [String: Any]
            #expect(format?["type"] as? String == "json_schema")
            #expect(format?["strict"] as? Bool == true)
            return (data, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        #expect(try await client.translate(sample, key: Data(UUID().uuidString.utf8)) == ["书", "浏览器"])
    }

    @Test func rejectsIncompleteMissingAndDuplicateIDs() throws {
        let valid = #"{"translations":[{"id":0,"text":"书"},{"id":1,"text":"浏览器"}]}"#
        let incomplete = try reply(status: "incomplete", text: valid)
        #expect(throws: TranslationFailure.invalidResponse) { try OpenAIRequest.decode(incomplete, count: 2) }
        for invalid in [
            #"{"translations":[{"id":0,"text":"书"}]}"#,
            #"{"translations":[{"id":0,"text":"书"},{"id":0,"text":"浏览器"}]}"#,
            #"{"translations":[{"id":0,"text":"书"},{"id":2,"text":"浏览器"}]}"#,
        ] {
            let response = try reply(text: invalid)
            #expect(throws: TranslationFailure.invalidResponse) { try OpenAIRequest.decode(response, count: 2) }
        }
    }

    @Test(arguments: [401, 404, 429])
    func responsesErrors(status: Int) async {
        let client = OfficialTranslation { request in
            return (Data(), HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!)
        }
        let expected: [Int: TranslationFailure] = [401: .authFailed, 404: .invalidModel, 429: .rateLimited]
        await #expect(throws: expected[status]!) {
            try await client.translate(sample, key: Data(UUID().uuidString.utf8))
        }
    }

    @Test func timeoutAndAccountQuota() async {
        let timeout = OfficialTranslation { _ in throw URLError(.timedOut) }
        await #expect(throws: TranslationFailure.timeout) {
            try await timeout.translate(sample, key: Data(UUID().uuidString.utf8))
        }
        let quota = OfficialTranslation { request in
            (Data(#"{"error":{"code":"insufficient_quota"}}"#.utf8),
             HTTPURLResponse(url: request.url!, statusCode: 429, httpVersion: nil, headerFields: nil)!)
        }
        await #expect(throws: TranslationFailure.quotaExceeded) {
            try await quota.translate(sample, key: Data(UUID().uuidString.utf8))
        }
    }
}
