import Foundation
import Security

enum OfficialProvider: String, CaseIterable, Sendable, Decodable {
    case deepl, openai, claude

    var label: String {
        switch self {
        case .deepl: "DeepL"
        case .openai: "OpenAI"
        case .claude: "Claude"
        }
    }
}

struct CredentialError: Error {
    let status: OSStatus

    var code: String {
        switch status {
        case errSecItemNotFound: "KEY_MISSING"
        case errSecInteractionNotAllowed, errSecNotAvailable: "KEYCHAIN_LOCKED"
        case errSecUserCanceled, errSecAuthFailed: "KEYCHAIN_DENIED"
        default: "KEYCHAIN_FAILED"
        }
    }
}

struct CredentialStore {
    private static let service = "com.huayue.translate.api"
    private let keychain: SecKeychain?

    static func current() throws -> CredentialStore {
        #if DEBUG
        if let path = ProcessInfo.processInfo.environment["HUAYUE_TEST_KEYCHAIN"] {
            var keychain: SecKeychain?
            try check(SecKeychainOpen(path, &keychain))
            return CredentialStore(keychain: keychain)
        }
        #endif
        return CredentialStore(keychain: nil)
    }

    func read(_ provider: OfficialProvider) throws -> Data? {
        var keychainStatus: SecKeychainStatus = 0
        try Self.check(SecKeychainGetStatus(keychain, &keychainStatus))
        guard keychainStatus & SecKeychainStatus(kSecUnlockStateStatus) != 0 else {
            throw CredentialError(status: errSecInteractionNotAllowed)
        }
        var query = matching(provider)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        // The file-based keychain can ignore LAContext. Keep the compatibility
        // flag for ACL failures or a lock between the status check and the read.
        query[kSecUseAuthenticationUI as String] = kSecUseAuthenticationUIFail
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        try Self.check(status)
        return item as? Data
    }

    func save(_ secret: Data, for provider: OfficialProvider) throws {
        let query = matching(provider) as CFDictionary
        let attributes = [kSecValueData as String: secret] as CFDictionary
        let updated = SecItemUpdate(query, attributes)
        if updated == errSecItemNotFound {
            var entry = attributesFor(provider)
            entry[kSecValueData as String] = secret
            entry[kSecAttrLabel as String] = "快译 · \(provider.label)"
            if let keychain { entry[kSecUseKeychain as String] = keychain }
            let added = SecItemAdd(entry as CFDictionary, nil)
            if added == errSecDuplicateItem {
                try Self.check(SecItemUpdate(query, attributes))
            } else {
                try Self.check(added)
            }
        } else {
            try Self.check(updated)
        }
    }

    func delete(_ provider: OfficialProvider) throws {
        let status = SecItemDelete(matching(provider) as CFDictionary)
        if status != errSecItemNotFound { try Self.check(status) }
    }

    private func attributesFor(_ provider: OfficialProvider) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.service,
            kSecAttrAccount as String: provider.rawValue,
            kSecAttrSynchronizable as String: false,
        ]
    }

    private func matching(_ provider: OfficialProvider) -> [String: Any] {
        var query = attributesFor(provider)
        if let keychain { query[kSecMatchSearchList as String] = [keychain] }
        return query
    }

    private static func check(_ status: OSStatus) throws {
        guard status == errSecSuccess else { throw CredentialError(status: status) }
    }

    #if DEBUG
    static func createTestChain(path: String) throws {
        let password = Data(UUID().uuidString.utf8)
        var keychain: SecKeychain?
        try password.withUnsafeBytes { bytes in
            try check(SecKeychainCreate(path, UInt32(bytes.count), bytes.baseAddress, false, nil, &keychain))
        }
    }
    #endif
}
