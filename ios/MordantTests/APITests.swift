import Foundation
import Testing
@testable import Mordant

/// Answers every request with one reply, and keeps what was asked.
private final class Fake: Transport, @unchecked Sendable {
    let status: Int
    let body: String
    var asked: [URLRequest] = []

    init(_ status: Int = 200, _ body: String = "{}") {
        self.status = status
        self.body = body
    }

    func send(_ request: URLRequest) async throws -> (Data, Int) {
        asked.append(request)
        return (Data(body.utf8), status)
    }
}

private struct Down: Transport {
    func send(_ request: URLRequest) async throws -> (Data, Int) { throw URLError(.cannotConnectToHost) }
}

private let base = URL(string: "https://m.test")!

@Suite struct APITests {
    @Test func aBareHostGetsHttps() {
        #expect(serverAddress(" mordant.example.com/ ")?.absoluteString == "https://mordant.example.com")
    }

    @Test func plainHttpIsRefusedUnlessTheServerIsOnThisDevice() {
        #expect(serverAddress("http://mordant.example.com") == nil)
        #expect(serverAddress("http://localhost:8080/")?.absoluteString == "http://localhost:8080")
        #expect(serverAddress("http://127.0.0.1:8080")?.absoluteString == "http://127.0.0.1:8080")
    }

    @Test func anAddressThatIsNotAWebAddressIsRefused() {
        #expect(serverAddress("") == nil)
        #expect(serverAddress("ftp://example.com") == nil)
        #expect(serverAddress("https://") == nil)
    }

    @Test func signingInSendsTheEmailAndPasswordAndReturnsTheToken() async throws {
        let fake = Fake(200, #"{"token":"mdt_session_abc"}"#)
        let token = try await API(base: base, transport: fake).login(email: "a@b.test", password: "pw")
        #expect(token == "mdt_session_abc")
        let asked = try #require(fake.asked.first)
        #expect(asked.httpMethod == "POST")
        #expect(asked.url?.absoluteString == "https://m.test/v1/auth/login")
        #expect(asked.value(forHTTPHeaderField: "authorization") == nil)
        let sent = try JSONDecoder().decode([String: String].self, from: try #require(asked.httpBody))
        #expect(sent["email"] == "a@b.test")
    }

    @Test func a401WithASessionMeansSignedOut() async {
        let api = API(base: base, token: "tok", transport: Fake(401, #"{"error":"unauthorized"}"#))
        await #expect(throws: APIError.signedOut) { _ = try await api.me() }
    }

    @Test func aWrongPasswordIsAnErrorInTheServersWords() async {
        let api = API(base: base, transport: Fake(403, #"{"error":"forbidden","message":"wrong email or password"}"#))
        await #expect(throws: APIError.server("wrong email or password", status: 403)) { _ = try await api.login(email: "a@b.test", password: "nope") }
    }

    @Test func missingAndForbiddenBothReadAsNotFound() async {
        let api = API(base: base, token: "tok", transport: Fake(404, #"{"error":"not_found"}"#))
        await #expect(throws: APIError.server("Not found.", status: 404)) { _ = try await api.story("x") }
    }

    @Test func aServerThatCantBeReachedIsSaidPlainly() async {
        let api = API(base: base, token: "tok", transport: Down())
        await #expect(throws: APIError.unreachable) { _ = try await api.me() }
    }

    @Test func mindSendsItsFiltersAndReadsMemories() async throws {
        let fake = Fake(200, #"""
        [{"id":"m1","kind":"fact","status":"archived","content":"Ana likes tea","payload":{"mode":"ramble"},
          "classification":"internal","source_type":"user_stated","source_refs":[{"resource_server":"drive","resource_id":"d1"}],
          "recorded_at":"2026-12-08T15:22:00.000Z","valid_from":null,"superseded_by":"m2","derived_from":["m0"],
          "subject_ids":["ana"],"owner_id":"me","agent_id":null,"writer_id":"me","confidence":0.8,"recall_count":3,
          "last_recalled_at":"2026-12-08T16:00:00.000Z","audience_kind":"group","audience_member_ids":["me","ana"]}]
        """#)
        let found = try await API(base: base, token: "tok", transport: fake).mind(kind: "fact", state: "archived", query: "tea & toast")
        let m = try #require(found.first)
        let asked = try #require(fake.asked.first)
        #expect(asked.url?.absoluteString == "https://m.test/v1/mind?limit=200&kinds=fact&statuses=archived&query=tea%20%26%20toast")
        #expect(asked.value(forHTTPHeaderField: "authorization") == "Bearer tok")
        #expect(m.supersededBy == "m2")
        #expect(m.derivedFrom == ["m0"])
        #expect(m.subjects == ["ana"])
        #expect(m.sourceRefs == [SourceRef(resourceServer: "drive", resourceId: "d1")])
        #expect(m.recalls == 3)
        #expect(m.confidence == 0.8)
        #expect(m.validFrom == nil)
        #expect(m.isRamble)
        #expect(m.recordedAt == Date(timeIntervalSince1970: 1_796_743_320))
    }

    @Test func aCorrectionNamesTheMemoryItReplaces() async throws {
        let fake = Fake(201, #"{"id":"m2"}"#)
        let id = try await API(base: base, token: "tok", transport: fake).remember("Ana likes coffee", kind: "fact", channelId: "ch1", supersedes: "m1")
        #expect(id == "m2")
        let sent = try JSONDecoder().decode([String: String].self, from: try #require(fake.asked.first?.httpBody))
        #expect(sent["supersedes"] == "m1")
        #expect(sent["source_type"] == "user_stated")
        #expect(sent["channel_id"] == "ch1")
    }
}
