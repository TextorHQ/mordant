// The vocabulary of memory, and the shapes the server answers with. No Android in this file.
package app.mordant

import java.time.Instant
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull

/** The five families of memory. Each has one dye. */
enum class Family(val label: String, val kinds: List<String>) {
    Experience("Experience", listOf("episode")),
    Knowledge("Knowledge", listOf("fact", "belief", "schema")),
    Capability("Capability", listOf("skill")),
    Self("Self", listOf("trait", "adaptation", "narrative")),
    Future("Future", listOf("intent")),
}

fun familyOf(kind: String): Family = Family.entries.firstOrNull { kind in it.kinds } ?: Family.Experience

/** A kind of memory. `science` is the term from memory research that the kind stands for. */
data class Kind(val name: String, val plural: String, val science: String, val says: String)

val KINDS: Map<String, Kind> = mapOf(
    "episode" to Kind("Episode", "Episodes", "episodic memory", "What happened, with when and who was there."),
    "fact" to Kind("Fact", "Facts", "semantic memory", "What is true. A fact is replaced, never erased."),
    "belief" to Kind("Belief", "Beliefs", "inference", "What the agent concluded, with how sure it is."),
    "schema" to Kind("Schema", "Schemas", "consolidated knowledge", "A model of one subject, built from many memories."),
    "skill" to Kind("Skill", "Skills", "procedural memory", "How to do something."),
    "trait" to Kind("Trait", "Traits", "the conceptual self", "A steady part of who the agent is."),
    "adaptation" to Kind("Adaptation", "Adaptations", "the working self", "How the agent works with one person."),
    "narrative" to Kind("Narrative", "Narratives", "autobiographical memory", "The agent's story of itself."),
    "intent" to Kind("Intent", "Intents", "prospective memory", "Something to do later."),
)

fun kindName(kind: String): String = KINDS[kind]?.name ?: kind

/** Kinds a person can write or correct by hand. */
val WRITABLE_KINDS = listOf("episode", "fact", "intent")
val SELF_KINDS = Family.Self.kinds

/** Plain words for each state a memory can be in. */
data class State(val name: String, val says: String)

val STATES: Map<String, State> = mapOf(
    "active" to State("Current", "Agents can recall this."),
    "archived" to State("Replaced", "A newer memory took its place. Agents no longer recall it."),
    "candidate" to State("Waiting", "Waiting for you: from a source that is not trusted yet, or an agent's proposal about itself. Agents can't use it until you agree."),
    "faded" to State("Faded", "Unused for a long time. Still here, but agents don't recall it by default."),
    "contested" to State("Contested", "Another memory disagrees with it."),
    "tombstoned" to State("Forgotten", "Its content was erased on request."),
)

/** A state is always written as a word, in lower case. */
fun stateWord(status: String): String = (STATES[status]?.name ?: status).lowercase()

/** The states a person can filter Mind by. The empty id means every state. */
val STATE_FILTERS = listOf("" to "Everything", "active" to "Current", "archived" to "Replaced", "candidate" to "Waiting", "faded" to "Faded")

val SOURCES: Map<String, String> = mapOf(
    "user_stated" to "said by a person", "observed" to "observed", "tool_output" to "from a tool", "document" to "from a document",
    "web" to "from the web", "other_agent" to "from another agent", "inferred" to "inferred", "consolidated" to "consolidated",
    "imported" to "imported",
)

val LEDGER_OPS: Map<String, String> = mapOf(
    "remember" to "Remembered", "supersede" to "Replaced", "promote" to "Trusted", "forget" to "Forgotten",
    "cascade_forget" to "Forgotten with its source",
)

data class Memory(
    val id: String,
    val kind: String,
    val status: String,
    val content: String,
    val payload: JsonObject?,
    val classification: String,
    val sourceType: String,
    val sourceRefs: List<String>,
    val recordedAt: Instant,
    val validFrom: Instant?,
    val validTo: Instant?,
    val supersededBy: String?,
    val derivedFrom: List<String>,
    val subjectIds: List<String>,
    val ownerId: String?,
    val agentId: String?,
    val writerId: String?,
    val confidence: Double?,
    val recallCount: Int,
    val lastRecalledAt: Instant?,
    val audienceKind: String,
    val audienceMemberIds: List<String>,
) {
    val isRamble: Boolean get() = payload?.str("mode") == "ramble"
}

/** A form a memory is kept in, beside its gist. `science` is the research term. */
data class Fidelity(val name: String, val science: String)

val FIDELITIES: Map<String, Fidelity> = mapOf(
    "verbatim" to Fidelity("Exact words", "verbatim trace"),
    "gist" to Fidelity("Gist", "gist trace"),
    "pointer" to Fidelity("Where to find it", "transactive memory"),
)

/** The parts of a situation, in the order they are shown. */
val CUES: List<Pair<String, String>> = listOf(
    "where" to "Where", "when" to "When", "what" to "What was going on", "why" to "Why", "how" to "How",
    "sense" to "Sensed", "feeling" to "Felt",
)

/** How a cue is known. */
val CUE_ORIGINS: Map<String, String> = mapOf(
    "observed" to "seen by Mordant", "stated" to "said by a person", "inferred" to "judged by the agent",
)

/** One form of a memory: its exact words, a later gist, or where the thing is kept. */
data class Trace(
    val modality: String,
    val fidelity: String,
    val origin: String,
    val content: String?,
    /** For a pointer: the place, as "server:id" with "§ anchor" when there is one. */
    val place: String?,
    val derivedBy: String?,
) {
    /** The line over a trace: its name, the research term, and only what differs. */
    val label: String
        get() = listOfNotNull(
            "${FIDELITIES[fidelity]?.name ?: fidelity}, ${FIDELITIES[fidelity]?.science ?: fidelity}",
            modality.takeIf { it != "text" },
            derivedBy?.takeIf { origin == "derived" }?.let { "made later by $it" },
        ).joinToString(" · ")
}

data class Cue(val dimension: String, val value: String, val origin: String)

/** The cues of one part of the situation, as one line: each value, then how it is known. */
fun situationLine(cues: List<Cue>, dimension: String): String? =
    cues.filter { it.dimension == dimension }.takeIf { it.isNotEmpty() }
        ?.joinToString(", ") { "${it.value} (${CUE_ORIGINS[it.origin] ?: it.origin})" }

/** Who reads a ramble to pull the ideas out of it. Null on the server means nobody: an agent does it later. */
data class Reader(val provider: String, val model: String)

/** One idea a model found in a ramble, kept as a memory of its own. */
data class Idea(val id: String, val kind: String, val status: String, val content: String, val bringsToMind: List<Pair<String, String>>)

/** One memory with its whole story, as `GET /v1/mind/:id` answers. */
data class MemoryStory(
    val memory: Memory,
    val traces: List<Trace>,
    val cues: List<Cue>,
    val associated: List<Memory>,
    val versions: List<Memory>,
    val derivedFrom: List<Memory>,
    val derivedInto: List<Memory>,
    val events: List<LedgerEvent>,
)

data class LedgerEvent(val at: Instant, val op: String, val actorId: String?)
data class Me(val id: String, val displayName: String, val role: String)
data class Principal(val id: String, val kind: String, val displayName: String, val role: String?)
data class Channel(val id: String, val name: String, val kind: String, val memberIds: List<String>)
data class KindCount(val kind: String, val status: String, val n: Int)
data class Meta(val version: String, val mode: String, val signupOpen: Boolean)

data class Grant(
    val id: String,
    val agentId: String,
    val actions: List<String>,
    val kinds: List<String>,
    val maxClassification: String,
    val tokenPrefix: String,
    val revokedAt: Instant?,
    val lastUsedAt: Instant?,
)

/** One recall, as the access log holds it: who asked, who would see the answer, and what was admitted. */
data class Decision(val at: Instant, val actorId: String?, val viewerIds: List<String>, val query: String, val admitted: Int)

// ---- reading JSON ----

fun JsonObject.str(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.content
fun JsonObject.int(key: String): Int? = (this[key] as? JsonPrimitive)?.intOrNull
fun JsonObject.obj(key: String): JsonObject? = this[key] as? JsonObject
fun JsonObject.list(key: String): List<JsonElement> = (this[key] as? JsonArray).orEmpty()
fun JsonObject.strings(key: String): List<String> = list(key).mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p !is JsonNull }?.content }
fun JsonObject.instant(key: String): Instant? = str(key)?.let { runCatching { Instant.parse(it) }.getOrNull() }
fun JsonElement?.objects(): List<JsonObject> = (this as? JsonArray).orEmpty().filterIsInstance<JsonObject>()

fun JsonObject.toMemory() = Memory(
    id = str("id").orEmpty(),
    kind = str("kind") ?: "episode",
    status = str("status") ?: "active",
    content = str("content").orEmpty(),
    payload = obj("payload"),
    classification = str("classification").orEmpty(),
    sourceType = str("source_type").orEmpty(),
    sourceRefs = list("source_refs").filterIsInstance<JsonObject>().map { "${it.str("resource_server")}:${it.str("resource_id")}" },
    recordedAt = instant("recorded_at") ?: Instant.EPOCH,
    validFrom = instant("valid_from"),
    validTo = instant("valid_to"),
    supersededBy = str("superseded_by"),
    derivedFrom = strings("derived_from"),
    subjectIds = strings("subject_ids"),
    ownerId = str("owner_id"),
    agentId = str("agent_id"),
    writerId = str("writer_id"),
    confidence = (this["confidence"] as? JsonPrimitive)?.doubleOrNull,
    recallCount = int("recall_count") ?: 0,
    lastRecalledAt = instant("last_recalled_at"),
    audienceKind = str("audience_kind") ?: "owner_only",
    audienceMemberIds = strings("audience_member_ids"),
)

fun JsonObject.toTrace(): Trace {
    val at = obj("locator")
    return Trace(
        modality = str("modality") ?: "text",
        fidelity = str("fidelity") ?: "gist",
        origin = str("origin") ?: "perceived",
        content = str("content"),
        place = at?.let { "${it.str("resource_server")}:${it.str("resource_id")}" + (it.str("anchor")?.let { a -> " § $a" } ?: "") },
        derivedBy = str("derived_by"),
    )
}

fun JsonObject.toCue() = Cue(str("dimension").orEmpty(), str("value").orEmpty(), str("origin").orEmpty())
fun JsonObject.toReader(): Reader? = obj("reader")?.let { Reader(it.str("provider").orEmpty(), it.str("model").orEmpty()) }

fun JsonObject.toIdeas(): List<Idea> = this["ideas"].objects().map { i ->
    Idea(
        id = i.str("id").orEmpty(),
        kind = i.str("kind") ?: "fact",
        status = i.str("status") ?: "active",
        content = i.str("content").orEmpty(),
        bringsToMind = i["associated"].objects().map { it.str("id").orEmpty() to it.str("content").orEmpty() },
    )
}

fun JsonObject.toStory() = MemoryStory(
    memory = obj("memory")!!.toMemory(),
    traces = this["traces"].objects().map { it.toTrace() },
    cues = this["cues"].objects().map { it.toCue() },
    associated = this["associated"].objects().map { it.toMemory() },
    versions = this["versions"].objects().map { it.toMemory() },
    derivedFrom = this["derived_from"].objects().map { it.toMemory() },
    derivedInto = this["derived_into"].objects().map { it.toMemory() },
    events = this["events"].objects().map { LedgerEvent(it.instant("at") ?: Instant.EPOCH, it.str("op").orEmpty(), it.str("actor_id")) },
)

fun JsonObject.toMe() = Me(str("id").orEmpty(), str("displayName").orEmpty(), str("role") ?: "member")
fun JsonObject.toPrincipal() = Principal(str("id").orEmpty(), str("kind") ?: "person", str("display_name").orEmpty(), str("role"))
fun JsonObject.toChannel() = Channel(str("id").orEmpty(), str("name").orEmpty(), str("kind") ?: "group", strings("member_ids"))
fun JsonObject.toKindCount() = KindCount(str("kind").orEmpty(), str("status").orEmpty(), int("n") ?: 0)
fun JsonObject.toMeta() = Meta(str("version").orEmpty(), str("mode").orEmpty(), (this["signup_open"] as? JsonPrimitive)?.booleanOrNull ?: false)

fun JsonObject.toGrant(): Grant {
    val details = obj("details") ?: JsonObject(emptyMap())
    return Grant(
        id = str("id").orEmpty(),
        agentId = str("agent_id").orEmpty(),
        actions = details.strings("actions"),
        kinds = details.strings("kinds"),
        maxClassification = details.str("max_classification").orEmpty(),
        tokenPrefix = str("token_prefix").orEmpty(),
        revokedAt = instant("revoked_at"),
        lastUsedAt = instant("last_used_at"),
    )
}

fun JsonObject.toDecision() =
    Decision(instant("at") ?: Instant.EPOCH, str("actor_id"), strings("viewer_ids"), str("query").orEmpty(), list("admitted_ids").size)
