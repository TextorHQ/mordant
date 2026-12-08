// The shell: sign-in, the three places (Ramble, Mind, Settings) and the way between them.
package app.mordant

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.List
import androidx.compose.material.icons.outlined.Create
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.adaptive.navigationsuite.NavigationSuiteScaffold
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

enum class Place(val label: String, val icon: ImageVector) {
    Ramble("Ramble", Icons.Outlined.Create),
    Mind("Mind", Icons.AutoMirrored.Outlined.List),
    Settings("Settings", Icons.Outlined.Settings),
}

@Composable
fun MordantApp(vm: MordantViewModel) {
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        if (vm.token == null) SignIn(vm) else Places(vm)
    }
}

@Composable
private fun SignIn(vm: MordantViewModel) {
    var creating by rememberSaveable { mutableStateOf(false) }
    var server by rememberSaveable { mutableStateOf(vm.server) }
    var name by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    var error by rememberSaveable { mutableStateOf<String?>(null) }
    var busy by rememberSaveable { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    fun submit() {
        val address = serverAddress(server)
        if (address == null) {
            error = "Give the server's https address. Plain http works only for a server on this device."
            return
        }
        busy = true
        error = null
        scope.launch {
            try {
                val api = Api(address)
                val token = if (creating) api.signup(name.trim(), email.trim(), password) else api.login(email.trim(), password)
                vm.signedIn(address, token)
            } catch (e: ApiError) {
                error = e.message
            } finally {
                busy = false
            }
        }
    }

    Page(Modifier.safeDrawingPadding().imePadding().verticalScroll(rememberScrollState())) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Mordant", Modifier.padding(top = 40.dp), style = MaterialTheme.typography.headlineMedium.serif)
            ScreenTitle(if (creating) "Create your account" else "Sign in")
            TextField(
                server, { server = it }, Modifier.fillMaxWidth(), singleLine = true,
                label = { Text("Server address") }, placeholder = { Text("mordant.example.com") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
            )
            if (creating) TextField(name, { name = it }, Modifier.fillMaxWidth(), singleLine = true, label = { Text("Your name") })
            TextField(
                email, { email = it }, Modifier.fillMaxWidth(), singleLine = true, label = { Text("Email") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
            )
            TextField(
                password, { password = it }, Modifier.fillMaxWidth(), singleLine = true,
                label = { Text(if (creating) "Password (12 or more characters)" else "Password") },
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            )
            ErrorText(error)
            MainButton(
                if (creating) "Create account" else "Sign in", ::submit,
                enabled = !busy && email.isNotBlank() && password.isNotEmpty() && (!creating || name.isNotBlank()),
            )
            TextButton({ creating = !creating; error = null }) {
                Text(if (creating) "Have an account? Sign in" else "New here? Create an account")
            }
        }
    }
}

@Composable
private fun Places(vm: MordantViewModel) {
    var place by rememberSaveable { mutableStateOf(Place.Ramble) }
    // The memories opened on top of Mind, oldest first. An entry is an id, or "id#subject" to mark who it is about.
    var open by rememberSaveable { mutableStateOf(arrayListOf<String>()) }
    var reload by rememberSaveable { mutableIntStateOf(0) }
    val who by rememberLoaded(vm, reload) { api -> Who(api.me(), api.principals(), api.channels()) }

    fun show(entry: String) { open = ArrayList(open + entry) }
    fun back() { open = ArrayList(open.dropLast(1)) }
    BackHandler(enabled = open.isNotEmpty()) { back() }

    NavigationSuiteScaffold(
        navigationSuiteItems = {
            Place.entries.forEach { p ->
                item(
                    selected = p == place,
                    onClick = { place = p; open = arrayListOf() },
                    icon = { Icon(p.icon, contentDescription = null) },
                    label = { Text(p.label) },
                )
            }
        },
    ) {
        when (val w = who) {
            Loaded.Busy -> Unit
            is Loaded.Failed -> Page(Modifier.statusBarsPadding()) {
                Column {
                    ErrorText(w.message)
                    TextButton({ reload++ }) { Text("Try again") }
                    TextButton({ vm.signOut() }) { Text("Sign out") }
                }
            }
            is Loaded.Ok -> {
                val entry = open.lastOrNull()
                when {
                    entry != null -> MemoryScreen(
                        vm, w.value, id = entry.substringBefore('#'), marked = entry.substringAfter('#', "").ifEmpty { null },
                        onBack = ::back, onOpen = ::show, onGone = { open = arrayListOf(); place = Place.Mind },
                    )
                    place == Place.Ramble -> RambleScreen(vm, w.value, onOpen = { place = Place.Mind; show(it) })
                    place == Place.Mind -> MindScreen(vm, w.value, onOpen = ::show, onRamble = { place = Place.Ramble })
                    else -> SettingsScreen(vm, w.value)
                }
            }
        }
    }
}
