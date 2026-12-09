// Ramble: say what is on your mind and keep it. Each ramble is stored whole, as an episode.
package app.mordant

import android.view.HapticFeedbackConstants
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

@Composable
fun RambleScreen(vm: MordantViewModel, who: Who, onOpen: (String) -> Unit) {
    val mine = remember(who) { who.channels.filter { who.me.id in it.memberIds && it.kind != "public" } }
    val justMe = remember(mine) { mine.firstOrNull { it.kind == "owner_only" } ?: mine.firstOrNull() }
    var text by rememberSaveable { mutableStateOf("") }
    var where by rememberSaveable { mutableStateOf(justMe?.id) }
    var error by rememberSaveable { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var justKept by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }
    val scope = rememberCoroutineScope()
    val view = LocalView.current

    // Who reads a ramble to pull the ideas out, if the server has anyone. People are told before they write.
    val reader by rememberLoaded(vm) { api -> api.reader().let { listOfNotNull(it) } }
    var ideas by remember { mutableStateOf<List<Idea>?>(null) }
    var note by remember { mutableStateOf<String?>(null) }

    val lately by rememberLoaded(vm, reload) { api ->
        api.mind(kind = "episode", limit = 100).filter { it.isRamble && it.writerId == who.me.id }.take(12)
    }

    fun keep() {
        val channel = where ?: return
        busy = true
        scope.launch {
            var made: String? = null
            error = vm.attempt { api ->
                made = api.remember(text.trim(), "episode", channel, payload = buildJsonObject { put("mode", "ramble") }, verbatim = true)
            }
            busy = false
            val kept = made ?: return@launch
            text = ""
            justKept = kept
            reload++
            view.performHapticFeedback(HapticFeedbackConstants.CONFIRM)
            ideas = null
            if ((reader as? Loaded.Ok)?.value.isNullOrEmpty()) {
                note = "Kept. Your next connected agent will pull the ideas out of it."
                return@launch
            }
            note = "Kept. Pulling the ideas out of it…"
            // The ramble is already kept. If the model fails, an agent can still do this.
            val failed = vm.attempt { api -> ideas = api.reflect(channel, kept) }
            note = when {
                failed != null -> "Kept. The ideas were not pulled out: $failed An agent can still do it."
                ideas.isNullOrEmpty() -> "Kept. Nothing in it needed a memory of its own."
                else -> null
            }
            if (!ideas.isNullOrEmpty()) reload++
        }
    }

    Page(Modifier.statusBarsPadding().imePadding()) {
        LazyColumn {
            item { ScreenTitle("Ramble") }
            item { Muted("Think out loud. Each ramble is kept whole, as an episode: what you said, when, and who was there.") }
            item {
                val r = (reader as? Loaded.Ok)?.value?.firstOrNull()
                Muted(
                    if (r != null) "Then ${r.model}, run by ${r.provider}, reads it and pulls out the ideas, each as a memory of its own. Your ramble's text is sent to ${r.provider} for that."
                    else "Your next connected agent pulls the ideas out of it, each as a memory of its own.",
                    Modifier.padding(vertical = 8.dp),
                )
            }
            item {
                TextField(
                    text, { text = it.take(20000) },
                    Modifier.fillMaxWidth().heightIn(min = 180.dp),
                    textStyle = MaterialTheme.typography.bodyLarge.serif,
                    placeholder = { Text("Say what's on your mind. Don't tidy it.", style = MaterialTheme.typography.bodyLarge.serif) },
                    label = { Text("Your ramble") },
                )
            }
            if (mine.size > 1) item {
                SectionHeader("Who was there")
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    mine.forEach { c ->
                        FilterChip(where == c.id, { where = c.id }, label = { Text(if (c.kind == "owner_only") "Just me" else c.name) })
                    }
                }
            }
            item {
                ErrorText(error)
                MainButton("Keep it", ::keep, enabled = !busy && text.isNotBlank() && where != null)
            }
            note?.let { item { Muted(it, Modifier.padding(top = 16.dp)) } }
            ideas?.takeIf { it.isNotEmpty() }?.let { found ->
                item { SectionHeader("What came out of it") }
                items(found, key = { "idea ${it.id}" }) { idea ->
                    Knot(idea.status, idea.content, kindName(idea.kind), { onOpen(idea.id) }, dye = LocalDyes.current.getValue(familyOf(idea.kind)))
                    idea.bringsToMind.forEach { (id, content) ->
                        // Starts at the same edge as the idea's text.
                        Muted("Brings to mind: $content", Modifier.clickable { onOpen(id) }.heightIn(min = 48.dp).padding(start = 16.dp))
                    }
                }
            }
            when (val l = lately) {
                Loaded.Busy -> Unit
                is Loaded.Failed -> item { ErrorText(l.message) }
                is Loaded.Ok -> if (l.value.isNotEmpty()) {
                    item { SectionHeader("Lately") }
                    items(l.value, key = { it.id }) { m ->
                        val meta = "${dayOf(m.recordedAt)}, ${timeOf(m.recordedAt)}"
                        if (m.id == justKept) KeptKnot(m, meta) { onOpen(m.id) } else Knot(m, meta, { onOpen(m.id) })
                    }
                }
            }
        }
    }
}

/** A ramble that was just kept: its stitch takes its dye over 220ms. With animations off, it changes at once. */
@Composable
private fun KeptKnot(m: Memory, meta: String, onClick: () -> Unit) {
    val dye = LocalDyes.current.getValue(familyOf(m.kind))
    val line = MaterialTheme.colorScheme.outlineVariant
    var dyed by remember(m.id) { mutableStateOf(false) }
    LaunchedEffect(m.id) { dyed = true }
    val colour by animateColorAsState(if (dyed) dye else line, tween(220), label = "kept")
    Knot(m, meta, onClick, dye = colour)
}
