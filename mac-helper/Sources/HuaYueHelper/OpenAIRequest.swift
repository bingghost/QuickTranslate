import Foundation

enum OpenAIRequest {
    private struct Answer: Decodable {
        struct Item: Decodable {
            struct Content: Decodable {
                let type: String
                let text: String?
            }
            let type: String
            let role: String?
            let content: [Content]?
        }
        let status: String
        let output: [Item]
        var incomplete_details: IncompleteDetails?
        struct IncompleteDetails: Decodable { let reason: String? }
    }

    static func make(_ input: OfficialInput, credential: String) throws -> URLRequest {
        let body: [String: Any] = [
            "model": try StructuredTranslation.model(input, default: "gpt-4.1-mini"),
            "instructions": try StructuredTranslation.instruction(input),
            "input": try StructuredTranslation.payload(input),
            "store": false,
            "max_output_tokens": StructuredTranslation.outputBudget(input),
            "text": ["format": [
                "type": "json_schema", "name": "huayue_translations",
                "strict": true, "schema": StructuredTranslation.schema,
            ]],
        ]
        var request = URLRequest(url: URL(string: "https://api.openai.com/v1/responses")!)
        request.httpMethod = "POST"
        request.setValue("Bearer \(credential)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        return request
    }

    static func decode(_ data: Data, count: Int) throws -> [String] {
        guard let answer = try? JSONDecoder().decode(Answer.self, from: data) else {
            throw TranslationFailure.invalidResponse
        }
        if answer.incomplete_details?.reason == "max_output_tokens" { throw TranslationFailure.truncated }
        guard answer.status == "completed" else {
            throw TranslationFailure.invalidResponse
        }
        let content = answer.output.filter { $0.type == "message" && $0.role == "assistant" }.flatMap { $0.content ?? [] }
        guard !content.contains(where: { $0.type == "refusal" }) else { throw TranslationFailure.invalidResponse }
        let text = content.filter { $0.type == "output_text" }.compactMap(\.text).joined()
        return try StructuredTranslation.decode(text, count: count)
    }
}
