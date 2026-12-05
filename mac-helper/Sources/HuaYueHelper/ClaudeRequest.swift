import Foundation

enum ClaudeRequest {
    private struct Answer: Decodable {
        struct Content: Decodable {
            let type: String
            let text: String?
        }
        let stop_reason: String?
        let content: [Content]
    }

    static func make(_ input: OfficialInput, credential: String) throws -> URLRequest {
        let body: [String: Any] = [
            "model": try StructuredTranslation.model(input, default: "claude-sonnet-4-6"),
            "system": try StructuredTranslation.instruction(input),
            "messages": [["role": "user", "content": try StructuredTranslation.payload(input)]],
            "max_tokens": StructuredTranslation.outputBudget(input),
            "output_config": ["format": ["type": "json_schema", "schema": StructuredTranslation.schema]],
        ]
        var request = URLRequest(url: URL(string: "https://api.anthropic.com/v1/messages")!)
        request.httpMethod = "POST"
        request.setValue(credential, forHTTPHeaderField: "x-api-key")
        request.setValue("2023-06-01", forHTTPHeaderField: "anthropic-version")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        return request
    }

    static func decode(_ data: Data, count: Int) throws -> [String] {
        guard let answer = try? JSONDecoder().decode(Answer.self, from: data) else {
            throw TranslationFailure.invalidResponse
        }
        if answer.stop_reason == "max_tokens" { throw TranslationFailure.truncated }
        guard answer.stop_reason == "end_turn" else { throw TranslationFailure.invalidResponse }
        let text = answer.content.filter { $0.type == "text" }.compactMap(\.text).joined()
        return try StructuredTranslation.decode(text, count: count)
    }
}
