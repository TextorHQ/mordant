// The client for a Mordant server. It speaks the same HTTP API as the web app. No UI in this file.
import Foundation

/// Sends one request. The app uses `URLSession`; tests pass their own.
protocol Transport: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, Int)
}

struct HTTPTransport: Transport {
    func send(_ request: URLRequest) async throws -> (Data, Int) {
        let (data, response) = try await URLSession.shared.data(for: request)
        return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
    }
}

enum APIError: Error, Equatable, LocalizedError {
    /// The server no longer accepts the session. The app drops the token and shows sign-in.
    case signedOut
    case unreachable
    case server(String, status: Int)

    var errorDescription: String? {
        switch self {
        case .signedOut: "You were signed out."
        case .unreachable: "Can't reach the server. Check the address and your connection."
        case .server(let message, _): message
        }
    }
}

/// Tidies a server address a person typed. A bare host gets https.
/// Plain http is refused unless the server is on this device, so a token never crosses a network in the clear.
/// Returns nil when the address can't be used.
func serverAddress(_ input: String) -> URL? {
    let typed = input.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !typed.isEmpty, var parts = URLComponents(string: typed.contains("://") ? typed : "https://\(typed)"),
          let host = parts.host, !host.isEmpty else { return nil }
    while parts.path.hasSuffix("/") { parts.path.removeLast() }
    switch parts.scheme?.lowercased() {
    case "https": return parts.url
    case "http": return ["localhost", "127.0.0.1"].contains(host) ? parts.url : nil
    default: return nil
    }
}

struct API: Sendable {
    let base: URL
    var token: String?
    var transport: any Transport = HTTPTransport()

    static let decoder: JSONDecoder = {
        let d = JSONDecoder()
        d.keyDecodingStrategy = .convertFromSnakeCase
        d.dateDecodingStrategy = .custom { decoder in
            let s = try decoder.singleValueContainer().decode(String.self)
            if let date = try? Date(s, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) { return date }
            if let date = try? Date(s, strategy: .iso8601) { return date }
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "not a date: \(s)"))
        }
        return d
    }()

    private struct Failure: Decodable {
        let error: String?
        let message: String?
    }

    private func call(_ method: String, _ path: String, body: [String: JSONValue]? = nil) async throws -> Data {
        guard let url = URL(string: base.absoluteString + path) else { throw APIError.server("That address can't be used.", status: 0) }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "accept")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "authorization") }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "content-type")
            request.httpBody = try JSONEncoder().encode(body)
        }
        let reply: (data: Data, status: Int)
        do {
            reply = try await transport.send(request)
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as URLError where error.code == .cancelled {
            throw CancellationError()
        } catch {
            throw APIError.unreachable
        }
        let (data, status) = reply
        if status == 401, token != nil { throw APIError.signedOut }
        guard (200...299).contains(status) else {
            let failure = try? Self.decoder.decode(Failure.self, from: data)
            let words = failure?.message ?? (failure?.error == "not_found" ? "Not found." : failure?.error) ?? "The server answered \(status)."
            throw APIError.server(words, status: status)
        }
        return data
    }

    private func get<T: Decodable>(_ path: String) async throws -> T {
        try Self.decode(await call("GET", path))
    }

    private static func decode<T: Decodable>(_ data: Data) throws -> T {
        do { return try decoder.decode(T.self, from: data) } catch { throw APIError.server("The server sent an answer this app can't read.", status: 0) }
    }

    private static func q(_ s: String) -> String {
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-._~")
        return s.addingPercentEncoding(withAllowedCharacters: allowed) ?? s
    }

    private struct Session: Decodable { let token: String }
    private struct Made: Decodable { let id: String }
    private struct Reading: Decodable { let reader: Reader? }
    private struct Reflected: Decodable { let ideas: [Idea] }

    /// Signs in and returns the session token.
    func login(email: String, password: String) async throws -> String {
        let s: Session = try Self.decode(await call("POST", "/v1/auth/login", body: ["email": .string(email), "password": .string(password)]))
        return s.token
    }

    func signup(name: String, email: String, password: String) async throws -> String {
        let s: Session = try Self.decode(await call("POST", "/v1/auth/signup", body: ["name": .string(name), "email": .string(email), "password": .string(password)]))
        return s.token
    }

    func logout() async throws { _ = try await call("POST", "/v1/auth/logout") }
    func me() async throws -> Me { try await get("/v1/me") }
    func principals() async throws -> [Principal] { try await get("/v1/principals") }
    func channels() async throws -> [Channel] { try await get("/v1/channels") }
    func summary() async throws -> [KindCount] { try await get("/v1/mind/summary") }
    func story(_ id: String) async throws -> MemoryStory { try await get("/v1/mind/\(Self.q(id))") }
    func grants() async throws -> [Grant] { try await get("/v1/grants") }
    func decisions(limit: Int = 20) async throws -> [Decision] { try await get("/v1/admin/decisions?limit=\(limit)") }

    /// Every memory the person may see, in any state. With a query, the best match comes first.
    func mind(kind: String = "", state: String = "", query: String = "", limit: Int = 200) async throws -> [Memory] {
        var params = ["limit=\(limit)"]
        if !kind.isEmpty { params.append("kinds=\(Self.q(kind))") }
        if !state.isEmpty { params.append("statuses=\(Self.q(state))") }
        if !query.isEmpty { params.append("query=\(Self.q(query))") }
        return try await get("/v1/mind?\(params.joined(separator: "&"))")
    }

    /// Keeps a memory and returns its id. With `supersedes`, it takes that memory's place.
    func remember(_ content: String, kind: String, channelId: String, supersedes: String? = nil, classification: String? = nil, payload: JSONValue? = nil, verbatim: Bool = false) async throws -> String {
        var body: [String: JSONValue] = ["content": .string(content), "kind": .string(kind), "channel_id": .string(channelId), "source_type": .string("user_stated")]
        if let supersedes { body["supersedes"] = .string(supersedes) }
        if let classification { body["classification"] = .string(classification) }
        if let payload { body["payload"] = payload }
        // A ramble is the person's own words, so they are kept as a verbatim trace too and can be quoted later.
        if verbatim {
            body["traces"] = .array([.object(["modality": .string("text"), "fidelity": .string("verbatim"), "origin": .string("perceived"), "content": .string(content)])])
        }
        let made: Made = try Self.decode(await call("POST", "/v1/memories", body: body))
        return made.id
    }

    /// Who would read a ramble to pull the ideas out of it, or nil when the server has no model for that.
    func reader() async throws -> Reader? {
        let r: Reading = try await get("/v1/reflect")
        return r.reader
    }

    /// Has the server's model pull the ideas out of one ramble. Each comes back as a memory of its own.
    func reflect(channelId: String, episodeId: String) async throws -> [Idea] {
        let r: Reflected = try Self.decode(await call("POST", "/v1/reflect", body: ["channel_id": .string(channelId), "episode_id": .string(episodeId)]))
        return r.ideas
    }

    func forget(_ id: String, channelId: String) async throws { _ = try await call("DELETE", "/v1/memories/\(Self.q(id))?channel_id=\(Self.q(channelId))") }
    func promote(_ id: String) async throws { _ = try await call("POST", "/v1/admin/memories/\(Self.q(id))/promote") }
}
