package app.mordant

import android.app.Application
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel

class MainActivity : ComponentActivity() {
    private val vm: MordantViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContent { MordantTheme { MordantApp(vm) } }
    }
}

/** Who is signed in, and the people and channels their memories name. */
data class Who(val me: Me, val people: List<Principal>, val channels: List<Channel>) {
    fun name(id: String): String = people.firstOrNull { it.id == id }?.displayName ?: id.take(8)
    fun nameOrYou(id: String): String = if (id == me.id) "you" else name(id)

    /** Who may recall a memory, in words. */
    fun audience(m: Memory): String =
        if (m.audienceKind == "public") "everyone" else m.audienceMemberIds.joinToString(", ") { nameOrYou(it) }
}

/** Holds the sign-in for as long as the app lives, and hands out an API client for it. */
class MordantViewModel(app: Application) : AndroidViewModel(app) {
    private val session = Session(app)

    var server by mutableStateOf(session.server.orEmpty())
        private set
    var token by mutableStateOf(session.token)
        private set

    val api: Api get() = Api(server, token)

    fun signedIn(server: String, token: String) {
        session.server = server
        session.token = token
        this.server = server
        this.token = token
    }

    /** Forgets the session on this device. */
    fun signOut() {
        session.token = null
        token = null
    }

    /** Runs one action. Returns what went wrong in words, or null when it worked. */
    suspend fun attempt(block: suspend (Api) -> Unit): String? =
        try {
            block(api)
            null
        } catch (e: SignedOut) {
            signOut()
            e.message
        } catch (e: ApiError) {
            e.message ?: "Something went wrong."
        }
}

sealed interface Loaded<out T> {
    data object Busy : Loaded<Nothing>
    data class Ok<T>(val value: T) : Loaded<T>
    data class Failed(val message: String) : Loaded<Nothing>
}

/** Loads something from the server, and loads it again when a key changes. */
@Composable
fun <T> rememberLoaded(vm: MordantViewModel, vararg keys: Any?, block: suspend (Api) -> T): State<Loaded<T>> =
    produceState<Loaded<T>>(Loaded.Busy, *keys) {
        value = try {
            Loaded.Ok(block(vm.api))
        } catch (e: SignedOut) {
            vm.signOut()
            Loaded.Failed(e.message.orEmpty())
        } catch (e: ApiError) {
            Loaded.Failed(e.message ?: "Something went wrong.")
        }
    }
