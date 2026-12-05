import Foundation
import Testing
@testable import HuaYueHelper

struct DeepLTests {
    private let sample = OfficialInput(
        provider: .deepl, sourceLanguage: "en", targetLanguage: "zh",
        texts: ["Book", "Browser"]
    )

    @Test func documentedEndpointAndFormat() async throws {
        let transport = OfficialTranslation { request in
            #expect(request.url?.absoluteString == "https://api-free.deepl.com/v2/translate")
            #expect(request.httpMethod == "POST")
            #expect(request.value(forHTTPHeaderField: "Authorization")?.hasPrefix("DeepL-Auth-Key ") == true)
            let raw = try #require(request.httpBody)
            let body = try #require(JSONSerialization.jsonObject(with: raw) as? [String: Any])
            #expect(body["source_lang"] as? String == "EN")
            #expect(body["target_lang"] as? String == "ZH-HANS")
            #expect(body["text"] as? [String] == ["Book", "Browser"])
            return (
                Data(#"{"translations":[{"text":"书"},{"text":"浏览器"}]}"#.utf8),
                HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            )
        }
        let credential = Data((UUID().uuidString + ":fx").utf8)
        #expect(try await transport.translate(sample, key: credential) == ["书", "浏览器"])
    }

    @Test(arguments: [403, 413, 429, 456, 503])
    func providerErrors(code: Int) async throws {
        let expected: [Int: TranslationFailure] = [
            403: .authFailed, 413: .inputTooLarge, 429: .rateLimited, 456: .quotaExceeded, 503: .unavailable,
        ]
        let transport = OfficialTranslation { request in
            #expect(request.url?.host == "api.deepl.com")
            return (Data(), HTTPURLResponse(url: request.url!, statusCode: code, httpVersion: nil, headerFields: nil)!)
        }
        await #expect(throws: expected[code]!) {
            try await transport.translate(sample, key: Data(UUID().uuidString.utf8))
        }
    }

    @Test func rejectsMalformedAndMissingTranslations() async throws {
        for body in ["{}", #"{ "translations": [{"text": "书"}] }"#,
                     #"{ "translations": [{"text":""},{"text":"浏览器"}] }"#] {
            let transport = OfficialTranslation { request in
                (Data(body.utf8), HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
            }
            await #expect(throws: TranslationFailure.invalidResponse) {
                try await transport.translate(sample, key: Data(UUID().uuidString.utf8))
            }
        }
    }
}
