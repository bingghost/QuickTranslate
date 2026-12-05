import Foundation

enum DeepLRequest {
    private struct Body: Encodable {
        let text: [String]
        let source_lang: String
        let target_lang: String
    }

    private struct Answer: Decodable {
        struct Entry: Decodable { let text: String }
        let translations: [Entry]
    }

    static func make(_ input: OfficialInput, credential: String) throws -> URLRequest {
        let plan = input.deepLPlan ?? "auto"
        guard ["auto", "free", "standard"].contains(plan) else { throw TranslationFailure.invalidRequest }
        let free = plan == "free" || (plan == "auto" && credential.hasSuffix(":fx"))
        let endpoint = free ? "https://api-free.deepl.com/v2/translate" : "https://api.deepl.com/v2/translate"
        let body = try JSONEncoder().encode(Body(
            text: input.texts,
            source_lang: language(input.sourceLanguage, target: false),
            target_lang: language(input.targetLanguage, target: true)
        ))
        guard body.count <= 128 * 1_024 else { throw TranslationFailure.inputTooLarge }
        var request = URLRequest(url: URL(string: endpoint)!)
        request.httpMethod = "POST"
        request.setValue("DeepL-Auth-Key \(credential)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        return request
    }

    static func decode(_ data: Data, count: Int) throws -> [String] {
        guard let reply = try? JSONDecoder().decode(Answer.self, from: data),
              reply.translations.count == count,
              reply.translations.allSatisfy({ !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }) else {
            throw TranslationFailure.invalidResponse
        }
        return reply.translations.map(\.text)
    }

    private static func language(_ code: String, target: Bool) throws -> String {
        switch code {
        case "zh": return target ? "ZH-HANS" : "ZH"
        case "zh-Hant": return target ? "ZH-HANT" : "ZH"
        case "en": return target ? "EN-US" : "EN"
        case "pt": return target ? "PT-BR" : "PT"
        case "ja", "ko", "fr", "de", "es", "it", "ru", "ar", "hi", "th", "vi":
            return code.uppercased()
        default: throw TranslationFailure.unsupportedLanguage
        }
    }
}
