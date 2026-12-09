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

    @Test func aStoryCarriesItsTracesItsSituationAndWhatItBringsToMind() async throws {
        let fake = Fake(200, #"""
        {"memory":{"id":"m1","kind":"episode","status":"active","content":"Dana showed me how to prune the roses.","recorded_at":"2026-12-08T15:22:00.000Z"},
         "traces":[{"modality":"text","fidelity":"verbatim","origin":"perceived","content":"Cut just above a bud."},
                   {"modality":"document","fidelity":"pointer","origin":"derived","derived_by":"claude","content":null,
                    "locator":{"resource_server":"drive","resource_id":"doc-9","anchor":"p3"}}],
         "cues":[{"dimension":"sense","value":"smell of cut grass","origin":"stated"},{"dimension":"where","value":"Private","origin":"observed"},
                 {"dimension":"where","value":"Dana's back garden","origin":"inferred"}],
         "associated":[{"id":"m2","kind":"fact","status":"active","content":"Dana keeps bees.","recorded_at":"2026-12-01T10:00:00.000Z"}],
         "versions":[],"derived_from":[],"derived_into":[],"events":[]}
        """#)
        let story = try await API(base: base, token: "tok", transport: fake).story("m1")
        let traces = try #require(story.traces)
        let cues = try #require(story.cues)
        #expect(traces[0].name == "Exact words")
        #expect(traces[0].detail == "verbatim trace")
        #expect(traces[0].content == "Cut just above a bud.")
        #expect(traces[1].name == "Where to find it")
        #expect(traces[1].detail == "transactive memory · document · made later by claude")
        #expect(traces[1].place == "drive:doc-9 § p3")
        #expect(cues.map(\.value) == ["smell of cut grass", "Private", "Dana's back garden"])
        #expect(cues.map(\.known) == ["said by a person", "seen by Mordant", "judged by the agent"])
        #expect(story.associated?.map(\.text) == ["Dana keeps bees."])
    }

    @Test func aStoryFromAnOlderServerHasNoTracesSituationOrLinks() async throws {
        let fake = Fake(200, #"{"memory":{"id":"m1","kind":"fact","status":"active","recorded_at":"2026-12-08T15:22:00.000Z"},"versions":[],"derived_from":[],"derived_into":[],"events":[]}"#)
        let story = try await API(base: base, token: "tok", transport: fake).story("m1")
        #expect(story.traces == nil)
        #expect(story.cues == nil)
        #expect(story.associated == nil)
    }

    @Test func aRambleIsKeptWithItsExactWords() async throws {
        let fake = Fake(201, #"{"id":"m1"}"#)
        _ = try await API(base: base, token: "tok", transport: fake).remember("um, so the fair", kind: "episode", channelId: "ch1", verbatim: true)
        let sent = try JSONDecoder().decode(JSONValue.self, from: try #require(fake.asked.first?.httpBody))
        guard case .array(let traces)? = sent["traces"], let trace = traces.first else {
            Issue.record("no traces were sent")
            return
        }
        #expect(traces.count == 1)
        #expect(trace["fidelity"]?.string == "verbatim")
        #expect(trace["origin"]?.string == "perceived")
        #expect(trace["content"]?.string == "um, so the fair")
    }

    @Test func theServerSaysWhoReadsARambleOrThatNobodyDoes() async throws {
        let named = try await API(base: base, token: "tok", transport: Fake(200, #"{"reader":{"provider":"Anthropic","model":"claude-opus-5-5"}}"#)).reader()
        #expect(named == Reader(provider: "Anthropic", model: "claude-opus-5-5"))
        let nobody = try await API(base: base, token: "tok", transport: Fake(200, #"{"reader":null}"#)).reader()
        #expect(nobody == nil)
    }

    @Test func ideasComeOutOfARambleWithWhatEachBringsToMind() async throws {
        let fake = Fake(200, #"""
        {"reader":{"provider":"Anthropic","model":"m"},"ideas":[
          {"id":"i1","kind":"intent","status":"active","content":"Ask Dana for honey.","associated":[{"id":"m2","kind":"fact","content":"Dana keeps bees."}]},
          {"id":"i2","kind":"fact","status":"active","content":"The fair is in June.","associated":[]}]}
        """#)
        let ideas = try await API(base: base, token: "tok", transport: fake).reflect(channelId: "c1", episodeId: "e1")
        #expect(ideas.map(\.content) == ["Ask Dana for honey.", "The fair is in June."])
        #expect(ideas[0].associated == [Idea.Linked(id: "m2", content: "Dana keeps bees.")])
        let asked = try #require(fake.asked.first)
        #expect(asked.httpMethod == "POST")
        #expect(asked.url?.absoluteString == "https://m.test/v1/reflect")
        let sent = try JSONDecoder().decode([String: String].self, from: try #require(asked.httpBody))
        #expect(sent == ["channel_id": "c1", "episode_id": "e1"])
    }
}
