// The client for a Mordant server. It speaks the same HTTP API as the web app. No Android in this file.
package app.mordant

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URLEncoder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

data class Reply(val status: Int, val body: String)

/** Sends one request. The app uses [HttpTransport]; tests pass their own. */
fun interface Transport {
    @Throws(IOException::class)
    fun send(method: String, url: String, token: String?, body: String?): Reply
}

open class ApiError(message: String, val status: Int = 0) : Exception(message)

/** The server no longer accepts the session. The app drops the token and shows sign-in. */
class SignedOut : ApiError("You were signed out.", 401)

private val LOCAL_HOSTS = setOf("localhost", "127.0.0.1", "10.0.2.2")

/**
 * Tidies a server address a person typed. A bare host gets https.
 * Plain http is refused unless the server is on this device, so a token never crosses a network in the clear.
 * Returns null when the address can't be used.
 */
fun serverAddress(input: String): String? {
    val typed = input.trim()
    if (typed.isEmpty()) return null
    val uri = runCatching { URI(if ("://" in typed) typed else "https://$typed") }.getOrNull() ?: return null
    val host = uri.host ?: return null
    val address = uri.toString().trimEnd('/')
    return when (uri.scheme?.lowercase()) {
        "https" -> address
        "http" -> address.takeIf { host in LOCAL_HOSTS }
        else -> null
    }
}

object HttpTransport : Transport {
    override fun send(method: String, url: String, token: String?, body: String?): Reply {
        val c = URI(url).toURL().openConnection() as HttpURLConnection
        try {
            c.requestMethod = method
            c.connectTimeout = 10_000
            c.readTimeout = 30_000
            c.instanceFollowRedirects = false
            c.setRequestProperty("accept", "application/json")
            if (token != null) c.setRequestProperty("authorization", "Bearer $token")
            if (body != null) {
                c.doOutput = true
                c.setRequestProperty("content-type", "application/json")
                c.outputStream.use { it.write(body.toByteArray()) }
            }
            val status = c.responseCode
            val stream = if (status >= 400) c.errorStream else c.inputStream
            return Reply(status, stream?.use { it.readBytes().decodeToString() }.orEmpty())
        } finally {
            c.disconnect()
        }
    }
}

class Api(private val base: String, private val token: String? = null, private val transport: Transport = HttpTransport) {

    private suspend fun call(method: String, path: String, body: JsonObject? = null): JsonElement = withContext(Dispatchers.IO) {
        val reply = try {
            transport.send(method, base + path, token, body?.toString())
        } catch (e: IOException) {
            throw ApiError("Can't reach the server. Check the address and your connection.")
        }
        if (reply.status == 401 && token != null) throw SignedOut()
        if (reply.status == 204) return@withContext JsonNull
        val data = runCatching { Json.parseToJsonElement(reply.body) }.getOrDefault(JsonNull)
        if (reply.status !in 200..299) {
            val o = data as? JsonObject
            val error = o?.str("error")
            throw ApiError(o?.str("message") ?: (if (error == "not_found") "Not found." else error) ?: "The server answered ${reply.status}.", reply.status)
        }
        data
    }

    private suspend fun obj(method: String, path: String, body: JsonObject? = null): JsonObject =
        call(method, path, body) as? JsonObject ?: throw ApiError("The server sent an answer this app can't read.")

    private fun q(s: String) = URLEncoder.encode(s, "UTF-8")

    suspend fun meta(): Meta = obj("GET", "/v1/meta").toMeta()

    /** Signs in and returns the session token. */
    suspend fun login(email: String, password: String): String =
        obj("POST", "/v1/auth/login", buildJsonObject { put("email", email); put("password", password) }).str("token")
            ?: throw ApiError("The server sent no session.")

    suspend fun signup(name: String, email: String, password: String): String =
        obj("POST", "/v1/auth/signup", buildJsonObject { put("name", name); put("email", email); put("password", password) }).str("token")
            ?: throw ApiError("The server sent no session.")

    suspend fun logout() { call("POST", "/v1/auth/logout") }
    suspend fun me(): Me = obj("GET", "/v1/me").toMe()
    suspend fun principals(): List<Principal> = call("GET", "/v1/principals").objects().map { it.toPrincipal() }
    suspend fun channels(): List<Channel> = call("GET", "/v1/channels").objects().map { it.toChannel() }
    suspend fun summary(): List<KindCount> = call("GET", "/v1/mind/summary").objects().map { it.toKindCount() }
    suspend fun story(id: String): MemoryStory = obj("GET", "/v1/mind/${q(id)}").toStory()
    suspend fun grants(): List<Grant> = call("GET", "/v1/grants").objects().map { it.toGrant() }
    suspend fun decisions(limit: Int = 20): List<Decision> = call("GET", "/v1/admin/decisions?limit=$limit").objects().map { it.toDecision() }

    /** Every memory the person may see, in any state. With a query, the best match comes first. */
    suspend fun mind(kind: String = "", state: String = "", query: String = "", limit: Int = 200): List<Memory> {
        val params = buildList {
            add("limit=$limit")
            if (kind.isNotEmpty()) add("kinds=${q(kind)}")
            if (state.isNotEmpty()) add("statuses=${q(state)}")
            if (query.isNotEmpty()) add("query=${q(query)}")
        }
        return call("GET", "/v1/mind?${params.joinToString("&")}").objects().map { it.toMemory() }
    }

    /** Keeps a memory and returns its id. With `supersedes`, it takes that memory's place. */
    suspend fun remember(
        content: String,
        kind: String,
        channelId: String,
        supersedes: String? = null,
        classification: String? = null,
        payload: JsonObject? = null,
        /** Keep the content as a verbatim trace too. A ramble is the person's own words, so they can be quoted later. */
        verbatim: Boolean = false,
    ): String = obj("POST", "/v1/memories", buildJsonObject {
        put("content", content)
        put("kind", kind)
        put("channel_id", channelId)
        put("source_type", "user_stated")
        if (supersedes != null) put("supersedes", supersedes)
        if (classification != null) put("classification", classification)
        if (payload != null) put("payload", payload)
        if (verbatim) putJsonArray("traces") {
            addJsonObject { put("modality", "text"); put("fidelity", "verbatim"); put("origin", "perceived"); put("content", content) }
        }
    }).str("id") ?: throw ApiError("The server kept the memory but sent no id.")

    /** Who would read a ramble to pull the ideas out of it, or null when the server has no model for that. */
    suspend fun reader(): Reader? = obj("GET", "/v1/reflect").toReader()

    /** Has the server's model pull the ideas out of one ramble. Each comes back as a memory of its own. */
    suspend fun reflect(channelId: String, episodeId: String): List<Idea> =
        obj("POST", "/v1/reflect", buildJsonObject { put("channel_id", channelId); put("episode_id", episodeId) }).toIdeas()

    suspend fun forget(id: String, channelId: String) { call("DELETE", "/v1/memories/${q(id)}?channel_id=${q(channelId)}") }
    suspend fun promote(id: String) { call("POST", "/v1/admin/memories/${q(id)}/promote") }
}
