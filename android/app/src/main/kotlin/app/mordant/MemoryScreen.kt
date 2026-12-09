// One memory on its own screen, with its whole story. Nothing about it is hidden.
package app.mordant

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MemoryScreen(
    vm: MordantViewModel,
    who: Who,
    id: String,
    marked: String?,
    onBack: () -> Unit,
    onOpen: (String) -> Unit,
    onGone: () -> Unit,
) {
    var reload by remember(id) { mutableIntStateOf(0) }
    val story by rememberLoaded(vm, id, reload) { it.story(id) }
    var error by remember(id) { mutableStateOf<String?>(null) }
    var correcting by rememberSaveable(id) { mutableStateOf(false) }
    var forgetting by rememberSaveable(id) { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val paper = MaterialTheme.colorScheme.background

    Column {
        TopAppBar(
            title = {},
            navigationIcon = { IconButton(onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") } },
            colors = TopAppBarDefaults.topAppBarColors(containerColor = paper, scrolledContainerColor = paper),
        )
        Page {
            when (val s = story) {
                Loaded.Busy -> Unit
                is Loaded.Failed -> ErrorText(s.message)
                is Loaded.Ok -> {
                    val m = s.value.memory
                    val mine = m.ownerId == who.me.id
                    // A correction keeps the same audience, so it is written in the channel with the same people.
                    val channel = who.channels.firstOrNull {
                        it.kind == m.audienceKind && (it.kind == "public" || it.memberIds.toSet() == m.audienceMemberIds.toSet())
                    }
                    val canCorrect = mine && m.status == "active" && m.kind in WRITABLE_KINDS && channel != null
                    val canForget = mine && m.status == "active" && channel != null
                    val ofSelf = m.kind in SELF_KINDS && m.agentId != null
                    val agent = m.agentId?.let(who::name).orEmpty()

                    LazyColumn {
                        item {
                            Column(
                                Modifier.fillMaxWidth()
                                    .stitch(LocalDyes.current.getValue(familyOf(m.kind)), MaterialTheme.colorScheme.outlineVariant, m.status)
                                    .padding(start = 16.dp),
                            ) {
                                Text(
                                    "${kindName(m.kind)} · ${whenOf(m.recordedAt)}" + if (m.status == "active") "" else " · ${stateWord(m.status)}",
                                    style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                Text(
                                    m.content,
                                    style = MaterialTheme.typography.headlineSmall.serif,
                                    color = if (m.status == "archived" || m.status == "faded") MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                                    textDecoration = if (m.status == "archived") TextDecoration.LineThrough else null,
                                )
                            }
                        }
                        m.supersededBy?.let { newer ->
                            item {
                                Muted("A newer memory replaced this one.", Modifier.padding(top = 16.dp))
                                TextButton({ onOpen(newer) }) { Text("See what replaced it") }
                            }
                        }
                        item { ErrorText(error) }
                        if (m.status == "candidate" && who.me.role != "member") item {
                            MainButton(if (ofSelf) "Make it part of $agent" else "Trust it", {
                                scope.launch {
                                    error = vm.attempt { it.promote(m.id) }
                                    reload++
                                }
                            }, Modifier.padding(top = 16.dp))
                            Muted(
                                if (ofSelf) "$agent proposed this about itself. Once you agree, it reads this as part of who it is" +
                                    (if (m.kind == "narrative") ", in place of its story so far." else ".")
                                else "Agents will be able to recall it.",
                            )
                        }
                        if (canCorrect) item {
                            OutlinedButton({ correcting = true }, Modifier.padding(top = 16.dp)) { Text("Correct it") }
                        }

                        item { SectionHeader("About this memory") }
                        item {
                            val k = KINDS[m.kind]
                            Fact("Kind", kindName(m.kind) + (k?.let { ", ${it.science}" } ?: ""))
                            Fact("State", "${stateWord(m.status)}. ${STATES[m.status]?.says.orEmpty()}")
                            Fact("Recorded", whenOf(m.recordedAt))
                            m.validFrom?.let { Fact("True from", whenOf(it)) }
                            m.validTo?.let { Fact("True until", whenOf(it)) }
                            Fact("Who was there", who.audience(m))
                            if (m.subjectIds.isNotEmpty()) Fact("About", buildAnnotatedString {
                                m.subjectIds.forEachIndexed { i, subject ->
                                    if (i > 0) append(", ")
                                    // The subject chosen in the weave is marked in bold, not in colour.
                                    if (subject == marked) withStyle(SpanStyle(fontWeight = FontWeight.Bold, textDecoration = TextDecoration.Underline)) { append(who.nameOrYou(subject)) }
                                    else append(who.nameOrYou(subject))
                                }
                            })
                            Fact("Came from", buildAnnotatedString {
                                append(SOURCES[m.sourceType] ?: m.sourceType)
                                m.agentId?.let { append(", written by ${who.name(it)}") }
                                withStyle(SpanStyle(fontFamily = FontFamily.Monospace)) { m.sourceRefs.forEach { append(" $it") } }
                            })
                            Fact("Sensitivity", m.classification)
                            m.confidence?.let { Fact("Confidence", "${(it * 100).roundToInt()}%") }
                            Fact(
                                "Recalled",
                                if (m.recallCount == 0) "never"
                                else "${m.recallCount} ${if (m.recallCount == 1) "time" else "times"}" + (m.lastRecalledAt?.let { ", last ${whenOf(it)}" } ?: ""),
                            )
                        }

                        if (s.value.cues.isNotEmpty()) {
                            item { SectionHeader("The situation") }
                            item {
                                val muted = MaterialTheme.colorScheme.onSurfaceVariant
                                CUES.forEach { (d, label) ->
                                    val of = s.value.cues.filter { it.dimension == d }
                                    if (of.isNotEmpty()) Fact(label, buildAnnotatedString {
                                        of.forEachIndexed { i, c ->
                                            append(if (i > 0) ", ${c.value} " else "${c.value} ")
                                            withStyle(SpanStyle(color = muted)) { append(c.known) }
                                        }
                                    })
                                }
                            }
                        }
                        if (s.value.traces.isNotEmpty()) {
                            item {
                                SectionHeader("Also kept as")
                                Muted("What you read above is the gist. An agent gets the gist, and asks for these when it needs them.")
                            }
                            items(s.value.traces) { t -> TraceRow(t) }
                        }

                        if (s.value.versions.size > 1) versions("How it changed", s.value.versions, m.id, onOpen)
                        if (s.value.derivedFrom.isNotEmpty()) versions("Built from", s.value.derivedFrom, null, onOpen)
                        if (s.value.derivedInto.isNotEmpty()) versions("Built into", s.value.derivedInto, null, onOpen)
                        if (s.value.associated.isNotEmpty()) versions("Brings to mind", s.value.associated, null, onOpen, sayCurrent = false)

                        item { SectionHeader("Record") }
                        items(s.value.events) { e ->
                            Text(
                                "${whenOf(e.at)}  ${LEDGER_OPS[e.op] ?: e.op}" + (e.actorId?.let { " by ${who.nameOrYou(it)}" } ?: ""),
                                Modifier.padding(vertical = 4.dp), style = MaterialTheme.typography.bodyMedium,
                            )
                        }
                        item { Muted("Every change is written to a ledger that can't be edited.", Modifier.padding(top = 8.dp)) }

                        if (canForget) item {
                            HorizontalDivider(Modifier.padding(top = 32.dp))
                            Muted(
                                "Forgetting erases this memory, its older versions and anything built from it. It can't be undone. If it is only wrong, correct it instead.",
                                Modifier.padding(top = 16.dp),
                            )
                            TextButton({ forgetting = true }) { Text("Forget this memory", color = MaterialTheme.colorScheme.error) }
                        }
                        item { Spacer(Modifier.height(32.dp)) }
                    }

                    if (correcting && channel != null) CorrectDialog(m, onDismiss = { correcting = false }) { text ->
                        correcting = false
                        scope.launch {
                            var made: String? = null
                            error = vm.attempt { made = it.remember(text, m.kind, channel.id, supersedes = m.id, classification = m.classification, payload = m.payload) }
                            made?.let(onOpen)
                        }
                    }
                    if (forgetting && channel != null) AlertDialog(
                        onDismissRequest = { forgetting = false },
                        title = { Text("Forget this memory?") },
                        text = { Text("It will be erased, with its older versions and anything built from it. This can't be undone.") },
                        confirmButton = {
                            TextButton({
                                forgetting = false
                                scope.launch {
                                    error = vm.attempt { it.forget(m.id, channel.id) }
                                    if (error == null) onGone()
                                }
                            }) { Text("Yes, erase it", color = MaterialTheme.colorScheme.error) }
                        },
                        dismissButton = { TextButton({ forgetting = false }) { Text("Keep it") } },
                    )
                }
            }
        }
    }
}

@Composable
private fun CorrectDialog(m: Memory, onDismiss: () -> Unit, onReplace: (String) -> Unit) {
    var text by rememberSaveable(m.id) { mutableStateOf(m.content) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Correct it") },
        text = {
            Column {
                Muted("The correction takes this memory's place. This one stays in your mind, marked replaced.")
                TextField(
                    text, { text = it.take(20000) }, Modifier.fillMaxWidth().padding(top = 12.dp).heightIn(min = 120.dp),
                    textStyle = MaterialTheme.typography.bodyLarge.serif, label = { Text("The correction") },
                )
            }
        },
        confirmButton = { TextButton({ onReplace(text.trim()) }, enabled = text.isNotBlank() && text.trim() != m.content) { Text("Replace with this") } },
        dismissButton = { TextButton(onDismiss) { Text("Cancel") } },
    )
}

@Composable
private fun Fact(label: String, value: String) = Fact(label, AnnotatedString(value))

@Composable
private fun Fact(label: String, value: AnnotatedString) {
    Column(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, style = MaterialTheme.typography.bodyMedium)
    }
}

/** One other form of the memory. It has no dye and no state word: it shares its memory's. Exact words are shown whole. */
@Composable
private fun TraceRow(t: Trace) {
    val line = MaterialTheme.colorScheme.outlineVariant
    Column(Modifier.fillMaxWidth().stitch(line, line, "archived").padding(start = 16.dp, top = 8.dp, bottom = 8.dp)) {
        val ink = MaterialTheme.colorScheme.onSurface
        Text(buildAnnotatedString {
            withStyle(SpanStyle(color = ink)) { append(t.name) }
            append(" ${t.detail}")
        }, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (t.fidelity == "pointer") {
            Text(buildAnnotatedString {
                append("Not held here. ")
                withStyle(SpanStyle(fontFamily = FontFamily.Monospace)) { append(t.place.orEmpty()) }
            }, style = MaterialTheme.typography.bodyMedium)
        } else Text(t.content.orEmpty(), style = MaterialTheme.typography.bodyLarge.serif)
    }
}

/** A thread of versions or sources. Their stitches are undyed: only the memory at the top of the screen is dyed. */
private fun LazyListScope.versions(title: String, list: List<Memory>, current: String?, onOpen: (String) -> Unit, sayCurrent: Boolean = true) {
    item { SectionHeader(title) }
    items(list, key = { "$title ${it.id}" }) { v ->
        val line = MaterialTheme.colorScheme.outlineVariant
        val here = v.id == current
        Column(
            Modifier.fillMaxWidth()
                .then(if (here || v.status == "tombstoned") Modifier else Modifier.clickable { onOpen(v.id) })
                .heightIn(min = 48.dp)
                .stitch(line, line, "archived")
                .padding(start = 16.dp, top = 8.dp, bottom = 8.dp),
        ) {
            Text(
                whenOf(v.recordedAt) + (if (sayCurrent || v.status != "active") " · ${stateWord(v.status)}" else "") + if (here) " · this one" else "",
                style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (v.status == "tombstoned") Muted("Forgotten. Its content was erased.")
            else Text(v.content, style = MaterialTheme.typography.bodyLarge.serif)
        }
    }
}
