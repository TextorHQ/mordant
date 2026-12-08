// The vocabulary of memory, and the shapes the server answers with. No UI in this file.
import Foundation

/// The five families of memory. Each has one dye. `identity` is the Self family: `self` is a reserved word in Swift.
enum Family: String, CaseIterable, Sendable {
    case experience, knowledge, capability, identity, future

    var kinds: [String] {
        switch self {
        case .experience: ["episode"]
        case .knowledge: ["fact", "belief", "schema"]
        case .capability: ["skill"]
        case .identity: ["trait", "adaptation", "narrative"]
        case .future: ["intent"]
        }
    }

    static func of(_ kind: String) -> Family { allCases.first { $0.kinds.contains(kind) } ?? .experience }
}

/// A kind of memory. `science` is the term from memory research that the kind stands for.
struct Kind: Sendable {
    let id: String
    let name: String
    let plural: String
    let science: String
    let says: String

    static let all: [Kind] = [
        Kind(id: "episode", name: "Episode", plural: "Episodes", science: "episodic memory", says: "What happened, with when and who was there."),
        Kind(id: "fact", name: "Fact", plural: "Facts", science: "semantic memory", says: "What is true. A fact is replaced, never erased."),
        Kind(id: "belief", name: "Belief", plural: "Beliefs", science: "inference", says: "What the agent concluded, with how sure it is."),
        Kind(id: "schema", name: "Schema", plural: "Schemas", science: "consolidated knowledge", says: "A model of one subject, built from many memories."),
        Kind(id: "skill", name: "Skill", plural: "Skills", science: "procedural memory", says: "How to do something."),
        Kind(id: "trait", name: "Trait", plural: "Traits", science: "the conceptual self", says: "A steady part of who the agent is."),
        Kind(id: "adaptation", name: "Adaptation", plural: "Adaptations", science: "the working self", says: "How the agent works with one person."),
        Kind(id: "narrative", name: "Narrative", plural: "Narratives", science: "autobiographical memory", says: "The agent's story of itself."),
        Kind(id: "intent", name: "Intent", plural: "Intents", science: "prospective memory", says: "Something to do later."),
    ]

    static func named(_ id: String) -> Kind? { all.first { $0.id == id } }
    static func name(_ id: String) -> String { named(id)?.name ?? id }

    /// Kinds a person can write or correct by hand.
    static let writable = ["episode", "fact", "intent"]
}

/// Plain words for each state a memory can be in.
enum MemoryState {
    static let names: [String: (name: String, says: String)] = [
        "active": ("Current", "Agents can recall this."),
        "archived": ("Replaced", "A newer memory took its place. Agents no longer recall it."),
        "candidate": ("Waiting", "Waiting for you: from a source that is not trusted yet, or an agent's proposal about itself. Agents can't use it until you agree."),
        "faded": ("Faded", "Unused for a long time. Still here, but agents don't recall it by default."),
        "contested": ("Contested", "Another memory disagrees with it."),
        "tombstoned": ("Forgotten", "Its content was erased on request."),
    ]

    /// A state is always written as a word, in lower case.
    static func word(_ status: String) -> String { (names[status]?.name ?? status).lowercased() }
    static func says(_ status: String) -> String { names[status]?.says ?? "" }

    /// The states a person can filter Mind by. The empty id means every state.
    static let filters: [(id: String, name: String)] = [("", "Everything"), ("active", "Current"), ("archived", "Replaced"), ("candidate", "Waiting"), ("faded", "Faded")]
}

let sourceWords: [String: String] = [
    "user_stated": "said by a person", "observed": "observed", "tool_output": "from a tool", "document": "from a document",
    "web": "from the web", "other_agent": "from another agent", "inferred": "inferred", "consolidated": "consolidated", "imported": "imported",
]

let ledgerWords: [String: String] = [
    "remember": "Remembered", "supersede": "Replaced", "promote": "Trusted", "forget": "Forgotten", "cascade_forget": "Forgotten with its source",
]

/// Any JSON value. A memory's payload is kept as it came, so a correction can send it back unchanged.
enum JSONValue: Codable, Hashable, Sendable {
    case null, bool(Bool), number(Double), string(String), array([JSONValue]), object([String: JSONValue])

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let v = try? c.decode(Bool.self) { self = .bool(v) }
        else if let v = try? c.decode(Double.self) { self = .number(v) }
        else if let v = try? c.decode(String.self) { self = .string(v) }
        else if let v = try? c.decode([JSONValue].self) { self = .array(v) }
        else { self = .object(try c.decode([String: JSONValue].self)) }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .null: try c.encodeNil()
        case .bool(let v): try c.encode(v)
        case .number(let v): try c.encode(v)
        case .string(let v): try c.encode(v)
        case .array(let v): try c.encode(v)
        case .object(let v): try c.encode(v)
        }
    }

    subscript(key: String) -> JSONValue? { if case .object(let o) = self { o[key] } else { nil } }
    var string: String? { if case .string(let s) = self { s } else { nil } }
}

struct SourceRef: Decodable, Hashable, Sendable {
    let resourceServer: String
    let resourceId: String
}

struct Memory: Decodable, Identifiable, Hashable, Sendable {
    let id: String
    var kind: String
    var status: String
    var content: String?
    var payload: JSONValue?
    var classification: String?
    var sourceType: String?
    var sourceRefs: [SourceRef]?
    var recordedAt: Date
    var validFrom: Date?
    var validTo: Date?
    var supersededBy: String?
    var derivedFrom: [String]?
    var subjectIds: [String]?
    var ownerId: String?
    var agentId: String?
    var writerId: String?
    var confidence: Double?
    var recallCount: Int?
    var lastRecalledAt: Date?
    var audienceKind: String?
    var audienceMemberIds: [String]?

    var text: String { content ?? "" }
    var recalls: Int { recallCount ?? 0 }
    var subjects: [String] { subjectIds ?? [] }
    var isRamble: Bool { payload?["mode"]?.string == "ramble" }
    var family: Family { Family.of(kind) }
}

struct LedgerEvent: Decodable, Hashable, Sendable {
    let at: Date
    let op: String
    let actorId: String?
}

/// One memory with its whole story, as `GET /v1/mind/:id` answers.
struct MemoryStory: Decodable, Sendable {
    let memory: Memory
    let versions: [Memory]
    let derivedFrom: [Memory]
    let derivedInto: [Memory]
    let events: [LedgerEvent]
}

struct Me: Decodable, Sendable {
    let id: String
    let displayName: String
    let role: String
}

struct Principal: Decodable, Identifiable, Sendable {
    let id: String
    let kind: String
    let displayName: String
    let role: String?
}

struct Channel: Decodable, Identifiable, Hashable, Sendable {
    let id: String
    let name: String
    let kind: String
    let memberIds: [String]
}

struct KindCount: Decodable, Sendable {
    let kind: String
    let status: String
    let n: Int
}

struct Grant: Decodable, Identifiable, Sendable {
    struct Details: Decodable, Sendable {
        let actions: [String]
        let kinds: [String]
        let maxClassification: String
    }
    let id: String
    let agentId: String
    let details: Details
    let tokenPrefix: String
    let revokedAt: Date?
    let lastUsedAt: Date?
}

/// One recall, as the access log holds it: who asked, who would see the answer, and what was admitted.
struct Decision: Decodable, Identifiable, Sendable {
    let id: String
    let at: Date
    let actorId: String?
    let viewerIds: [String]
    let query: String?
    let admittedIds: [String]
}

/// Who is signed in, and the people and channels their memories name.
struct Who: Sendable {
    let me: Me
    let people: [Principal]
    let channels: [Channel]

    func name(_ id: String) -> String { people.first { $0.id == id }?.displayName ?? String(id.prefix(8)) }
    func nameOrYou(_ id: String) -> String { id == me.id ? "you" : name(id) }

    /// Who may recall a memory, in words.
    func audience(_ m: Memory) -> String {
        m.audienceKind == "public" ? "everyone" : (m.audienceMemberIds ?? []).map(nameOrYou).joined(separator: ", ")
    }
}
