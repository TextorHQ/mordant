// Settings: who is signed in, and everything the account holds: people and agents, channels, grants and the recall log.
// This screen shows; it does not change. Adding people, channels and grants is done in the web app.
package app.mordant

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

@Composable
fun SettingsScreen(vm: MordantViewModel, who: Who) {
    val admin = who.me.role != "member"
    val grants by rememberLoaded(vm, admin) { if (admin) it.grants() else emptyList() }
    val recalls by rememberLoaded(vm, admin) { if (admin) it.decisions() else emptyList() }
    val scope = rememberCoroutineScope()

    Page(Modifier.statusBarsPadding()) {
        LazyColumn {
            item { ScreenTitle("Settings") }

            item { SectionHeader("Account") }
            item {
                Line(who.me.displayName, "Signed in as ${who.me.role}")
                Line(vm.server, "Server", mono = true)
                OutlinedButton({
                    scope.launch {
                        vm.attempt { it.logout() }
                        vm.signOut()
                    }
                }, Modifier.padding(top = 8.dp)) { Text("Sign out") }
            }

            item { SectionHeader("People and agents") }
            item { Muted("People are who your agents talk with. Each agent has its own identity and its own grant.") }
            items(who.people, key = { "p ${it.id}" }) { p ->
                Line(p.displayName + if (p.id == who.me.id) " (you)" else "", p.kind)
            }

            item { SectionHeader("Channels") }
            item { Muted("A channel is where an agent talks. A memory recorded there is only recalled where everyone present was also there.") }
            items(who.channels, key = { "c ${it.id}" }) { c ->
                Line(c.name, "${c.kind.replace('_', ' ')} · ${c.memberIds.joinToString(", ") { who.name(it) }}")
            }

            if (admin) {
                item { SectionHeader("Agent grants") }
                item { Muted("A grant lets one agent act for you.") }
                when (val g = grants) {
                    Loaded.Busy -> Unit
                    is Loaded.Failed -> item { ErrorText(g.message) }
                    is Loaded.Ok -> {
                        if (g.value.isEmpty()) item { Muted("No agent has a grant yet.", Modifier.padding(top = 8.dp)) }
                        items(g.value, key = { "g ${it.id}" }) { grant ->
                            val used = when {
                                grant.revokedAt != null -> "revoked"
                                grant.lastUsedAt != null -> "last used ${whenOf(grant.lastUsedAt)}"
                                else -> "never used"
                            }
                            Line(
                                who.name(grant.agentId),
                                "${grant.actions.joinToString(", ")} · ${grant.kinds.joinToString(", ")} · up to ${grant.maxClassification} · $used",
                            )
                        }
                    }
                }

                item { SectionHeader("Recent recalls") }
                item { Muted("Every recall is logged with who would see the answer and how much was admitted.") }
                when (val r = recalls) {
                    Loaded.Busy -> Unit
                    is Loaded.Failed -> item { ErrorText(r.message) }
                    is Loaded.Ok -> {
                        if (r.value.isEmpty()) item { Muted("Nothing has been recalled yet.", Modifier.padding(top = 8.dp)) }
                        items(r.value) { d ->
                            Line(
                                d.query.ifEmpty { "No question" },
                                "${whenOf(d.at)} · ${d.actorId?.let(who::name) ?: "unknown"} · seen by ${d.viewerIds.joinToString(", ") { who.nameOrYou(it) }} · ${d.admitted} admitted",
                            )
                        }
                    }
                }
            } else {
                item { Muted("Only the account's owner and admins can see grants and the recall log.", Modifier.padding(top = 24.dp)) }
            }

            item { Muted("To add people, channels and grants, use the web app at ${vm.server}.", Modifier.padding(top = 24.dp, bottom = 32.dp)) }
        }
    }
}

@Composable
private fun Line(title: String, under: String, mono: Boolean = false) {
    Column(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
        Text(title, style = MaterialTheme.typography.bodyLarge, fontFamily = if (mono) FontFamily.Monospace else null)
        Text(under, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
