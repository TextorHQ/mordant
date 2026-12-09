package app.mordant

import java.io.IOException
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** Answers every request with one reply, and keeps what was asked. */
private class Fake(private val status: Int = 200, private val body: String = "{}") : Transport {
    val asked = mutableListOf<List<String?>>()
    override fun send(method: String, url: String, token: String?, body: String?): Reply {
        asked += listOf(method, url, token, body)
        return Reply(status, this.body)
    }
}

class ApiTest {
    @Test
    fun `a bare host gets https`() {
        assertEquals("https://mordant.example.com", serverAddress(" mordant.example.com/ "))
    }

    @Test
    fun `plain http is refused unless the server is on this device`() {
        assertNull(serverAddress("http://mordant.example.com"))
        assertEquals("http://10.0.2.2:8080", serverAddress("http://10.0.2.2:8080"))
        assertEquals("http://localhost:8080", serverAddress("http://localhost:8080/"))
    }

    @Test
    fun `an address that is not a web address is refused`() {
        assertNull(serverAddress(""))
        assertNull(serverAddress("ftp://example.com"))
        assertNull(serverAddress("https://"))
    }

    @Test
    fun `signing in sends the email and password and returns the token`() = runBlocking {
        val fake = Fake(body = """{"token":"mdt_session_abc"}""")
        assertEquals("mdt_session_abc", Api("https://m.test", transport = fake).login("a@b.test", "pw"))
        val (method, url, token, body) = fake.asked.single()
        assertEquals("POST", method)
        assertEquals("https://m.test/v1/auth/login", url)
        assertNull(token)
        assertEquals("a@b.test", (Json.parseToJsonElement(body!!) as JsonObject).str("email"))
    }

    @Test
    fun `a 401 with a session means signed out`() {
        val api = Api("https://m.test", "tok", Fake(401, """{"error":"unauthorized"}"""))
        assertThrows(SignedOut::class.java) { runBlocking { api.me() } }
    }

    @Test
    fun `a wrong password is an error in the server's words, not a sign-out`() {
        val api = Api("https://m.test", transport = Fake(403, """{"error":"forbidden","message":"wrong email or password"}"""))
        val e = assertThrows(ApiError::class.java) { runBlocking { api.login("a@b.test", "nope") } }
        assertFalse(e is SignedOut)
        assertEquals("wrong email or password", e.message)
    }

    @Test
    fun `missing and forbidden both read as not found`() {
        val api = Api("https://m.test", "tok", Fake(404, """{"error":"not_found"}"""))
        val e = assertThrows(ApiError::class.java) { runBlocking { api.story("x") } }
        assertEquals("Not found.", e.message)
    }

    @Test
    fun `a server that can't be reached is said plainly`() {
        val api = Api("https://m.test", "tok") { _, _, _, _ -> throw IOException("boom") }
        val e = assertThrows(ApiError::class.java) { runBlocking { api.me() } }
        assertTrue(e.message!!.startsWith("Can't reach the server"))
    }

    @Test
    fun `mind sends its filters and reads memories`() = runBlocking {
        val fake = Fake(
            body = """[{"id":"m1","kind":"fact","status":"archived","content":"Ana likes tea","payload":{"mode":"ramble"},
              "classification":"internal","source_type":"user_stated","source_refs":[{"resource_server":"drive","resource_id":"d1"}],
              "recorded_at":"2026-12-08T15:22:00.000Z","valid_from":null,"superseded_by":"m2","derived_from":["m0"],
              "subject_ids":["ana"],"owner_id":"me","agent_id":null,"writer_id":"me","confidence":0.8,"recall_count":3,
              "last_recalled_at":"2026-12-08T16:00:00.000Z","audience_kind":"group","audience_member_ids":["me","ana"]}]""",
        )
        val m = Api("https://m.test", "tok", fake).mind(kind = "fact", state = "archived", query = "tea & toast").single()
        assertEquals("https://m.test/v1/mind?limit=200&kinds=fact&statuses=archived&query=tea+%26+toast", fake.asked.single()[1])
        assertEquals("tok", fake.asked.single()[2])
        assertEquals("m2", m.supersededBy)
        assertEquals(listOf("m0"), m.derivedFrom)
        assertEquals(listOf("ana"), m.subjectIds)
        assertEquals(listOf("drive:d1"), m.sourceRefs)
        assertEquals(3, m.recallCount)
        assertEquals(0.8, m.confidence!!, 0.0)
        assertNull(m.validFrom)
        assertNull(m.agentId)
        assertTrue(m.isRamble)
    }

    @Test
    fun `a correction names the memory it replaces`() = runBlocking {
        val fake = Fake(201, """{"id":"m2"}""")
        assertEquals("m2", Api("https://m.test", "tok", fake).remember("Ana likes coffee", "fact", "ch1", supersedes = "m1"))
        val sent = Json.parseToJsonElement(fake.asked.single()[3]!!) as JsonObject
        assertEquals("m1", sent.str("supersedes"))
        assertEquals("user_stated", sent.str("source_type"))
        assertEquals("ch1", sent.str("channel_id"))
    }

    @Test
    fun `a memory's story carries its traces, its situation and what it brings to mind`() = runBlocking {
        val fake = Fake(body = """{"memory":{"id":"m1","kind":"episode","content":"Dana showed me how to prune the roses."},
            "traces":[{"modality":"text","fidelity":"verbatim","origin":"perceived","content":"Cut just above a bud."},
                      {"modality":"document","fidelity":"pointer","origin":"derived","derived_by":"claude","locator":{"resource_server":"drive","resource_id":"doc-9","anchor":"p3"}}],
            "cues":[{"dimension":"sense","value":"smell of cut grass","origin":"stated"},{"dimension":"where","value":"Private","origin":"observed"},
                    {"dimension":"where","value":"Dana's back garden","origin":"inferred"}],
            "associated":[{"id":"m2","kind":"fact","content":"Dana keeps bees."}],
            "versions":[],"derived_from":[],"derived_into":[],"events":[]}""")
        val story = Api("https://m.test", "t", fake).story("m1")
        assertEquals("Exact words" to "verbatim trace", story.traces[0].name to story.traces[0].detail)
        assertEquals("Cut just above a bud.", story.traces[0].content)
        assertEquals("Where to find it" to "transactive memory · document · made later by claude", story.traces[1].name to story.traces[1].detail)
        assertEquals("drive:doc-9 § p3", story.traces[1].place)
        assertEquals(
            listOf("smell of cut grass" to "said by a person", "Private" to "seen by Mordant", "Dana's back garden" to "judged by the agent"),
            story.cues.map { it.value to it.known },
        )
        assertEquals(listOf("Dana keeps bees."), story.associated.map { it.content })
    }

    @Test
    fun `a story from an older server has no traces, situation or links`() = runBlocking {
        val story = Api("https://m.test", "t", Fake(body = """{"memory":{"id":"m1"},"versions":[],"derived_from":[],"derived_into":[],"events":[]}""")).story("m1")
        assertTrue(story.traces.isEmpty() && story.cues.isEmpty() && story.associated.isEmpty())
    }

    @Test
    fun `a ramble is kept with its exact words`() = runBlocking {
        val fake = Fake(body = """{"id":"m1"}""")
        Api("https://m.test", "t", fake).remember("um, so the fair", "episode", "c1", verbatim = true)
        val sent = Json.parseToJsonElement(fake.asked.single()[3]!!) as JsonObject
        val trace = sent["traces"].objects().single()
        assertEquals(listOf("text", "verbatim", "perceived", "um, so the fair"), listOf("modality", "fidelity", "origin", "content").map { trace.str(it) })
    }

    @Test
    fun `the server says who reads a ramble, or that nobody does`() = runBlocking {
        assertEquals(Reader("Anthropic", "claude-opus-5-5"), Api("https://m.test", "t", Fake(body = """{"reader":{"provider":"Anthropic","model":"claude-opus-5-5"}}""")).reader())
        assertNull(Api("https://m.test", "t", Fake(body = """{"reader":null}""")).reader())
    }

    @Test
    fun `ideas come out of a ramble with what each brings to mind`() = runBlocking {
        val fake = Fake(body = """{"reader":{"provider":"Anthropic","model":"m"},"ideas":[
            {"id":"i1","kind":"intent","status":"active","content":"Ask Dana for honey.","associated":[{"id":"m2","kind":"fact","content":"Dana keeps bees."}]},
            {"id":"i2","kind":"fact","status":"active","content":"The fair is in June.","associated":[]}]}""")
        val ideas = Api("https://m.test", "t", fake).reflect("c1", "e1")
        assertEquals(listOf("Ask Dana for honey.", "The fair is in June."), ideas.map { it.content })
        assertEquals(listOf("m2" to "Dana keeps bees."), ideas[0].bringsToMind)
        val (method, url, _, body) = fake.asked.single()
        assertEquals("POST", method)
        assertEquals("https://m.test/v1/reflect", url)
        assertEquals("""{"channel_id":"c1","episode_id":"e1"}""", body)
    }
}
