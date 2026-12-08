// Holds the sign-in for as long as the app lives, and hands out an API client for it.
import Foundation
import Observation
import Security

/// The session token in the Keychain. It stays on this device and is not in backups.
enum Keychain {
    private static let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "app.mordant.session",
        kSecAttrAccount as String: "token",
    ]

    static var token: String? {
        get {
            var out: CFTypeRef?
            let find = query.merging([kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]) { _, new in new }
            guard SecItemCopyMatching(find as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
            return String(data: data, encoding: .utf8)
        }
        set {
            SecItemDelete(query as CFDictionary)
            guard let newValue else { return }
            let add = query.merging([
                kSecValueData as String: Data(newValue.utf8),
                kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
            ]) { _, new in new }
            SecItemAdd(add as CFDictionary, nil)
        }
    }
}

@MainActor
@Observable
final class Store {
    private(set) var server: URL? = UserDefaults.standard.url(forKey: "server")
    private(set) var token: String? = Keychain.token
    private(set) var who: Who?
    var loadError: String?
    /// Changes when a memory is kept, corrected, trusted or forgotten, so lists load again.
    private(set) var changes = 0

    var api: API? { server.map { API(base: $0, token: token) } }
    var signedIn: Bool { token != nil && server != nil }

    func signedIn(server: URL, token: String) {
        UserDefaults.standard.set(server, forKey: "server")
        Keychain.token = token
        self.server = server
        self.token = token
    }

    /// Forgets the session on this device.
    func signOut() {
        Keychain.token = nil
        token = nil
        who = nil
    }

    func changed() { changes += 1 }

    func loadWho() async {
        loadError = await attempt { api in
            async let me = api.me(), people = api.principals(), channels = api.channels()
            self.who = try await Who(me: me, people: people, channels: channels)
        }
    }

    /// Runs one action. Returns what went wrong in words, or nil when it worked.
    @discardableResult
    func attempt(_ action: (API) async throws -> Void) async -> String? {
        guard let api else { return "No server is set." }
        do {
            try await action(api)
            return nil
        } catch is CancellationError {
            return nil
        } catch APIError.signedOut {
            signOut()
            return APIError.signedOut.errorDescription
        } catch {
            return error.localizedDescription
        }
    }
}
