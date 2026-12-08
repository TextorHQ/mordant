// The mind: walk through every memory you may see, in any state, or ask for one.
package app.mordant

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SearchBar
import androidx.compose.material3.SearchBarDefaults
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.min

private val SubjectColumn = 72.dp
private val Lane = 8.dp
private val Cell = 12.dp

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MindScreen(vm: MordantViewModel, who: Who, onOpen: (String) -> Unit, onRamble: () -> Unit) {
    var kind by rememberSaveable { mutableStateOf("") }
    var state by rememberSaveable { mutableStateOf("") }
    var typed by rememberSaveable { mutableStateOf("") }
    var asked by rememberSaveable { mutableStateOf("") }
    var weave by rememberSaveable { mutableStateOf(false) }
    var subject by rememberSaveable { mutableStateOf("") }

    val summary by rememberLoaded(vm) { it.summary() }
    val memories by rememberLoaded(vm, kind, state, asked) { it.mind(kind, state, asked) }
    val counts = (summary as? Loaded.Ok)?.value.orEmpty().filter { state.isEmpty() || it.status == state }
    val sideways = rememberScrollState()

    Page(Modifier.statusBarsPadding()) {
        LazyColumn {
            item { ScreenTitle("Mind") }
            item {
                SearchBar(
                    inputField = {
                        SearchBarDefaults.InputField(
                            query = typed,
                            onQueryChange = { typed = it; if (it.isEmpty()) asked = "" },
                            onSearch = { asked = it.trim() },
                            expanded = false,
                            onExpandedChange = {},
                            placeholder = { Text("Ask your memory", style = MaterialTheme.typography.bodyLarge.serif) },
                        )
                    },
                    expanded = false,
                    onExpandedChange = {},
                    modifier = Modifier.fillMaxWidth(),
                ) {}
            }
            item {
                SingleChoiceSegmentedButtonRow(Modifier.padding(top = 16.dp)) {
                    listOf("Thread", "Weave").forEachIndexed { i, name ->
                        SegmentedButton(
                            selected = weave == (i == 1),
                            onClick = { weave = i == 1; subject = "" },
                            shape = SegmentedButtonDefaults.itemShape(index = i, count = 2),
                        ) { Text(name) }
                    }
                }
            }
            item {
                ChipRow {
                    STATE_FILTERS.forEach { (id, name) -> FilterChip(state == id, { state = id }, label = { Text(name) }) }
                }
            }
            item {
                ChipRow {
                    FilterChip(kind.isEmpty(), { kind = "" }, label = { Text("All memory ${counts.sumOf { it.n }}") })
                    KINDS.forEach { (id, k) ->
                        val n = counts.filter { it.kind == id }.sumOf { it.n }
                        FilterChip(kind == id, { kind = id }, label = { Text("${k.plural} $n") }, leadingIcon = { LegendStitch(id) })
                    }
                }
            }
            KINDS[kind]?.let { k ->
                item {
                    Text("${k.plural}. ${k.says}", Modifier.padding(top = 8.dp), style = MaterialTheme.typography.bodyMedium)
                    Text(k.science, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            when (val m = memories) {
                Loaded.Busy -> Unit
                is Loaded.Failed -> item { ErrorText(m.message) }
                is Loaded.Ok -> {
                    if (asked.isNotEmpty()) item {
                        val n = m.value.size
                        Muted("$n ${if (n == 1) "memory matches" else "memories match"} “$asked”, best match first.", Modifier.padding(top = 8.dp))
                    }
                    when {
                        m.value.isEmpty() && (asked.isNotEmpty() || kind.isNotEmpty() || state.isNotEmpty()) ->
                            item { Muted("Nothing here matches.", Modifier.padding(top = 24.dp)) }
                        m.value.isEmpty() -> item {
                            Muted("Nothing is remembered yet.", Modifier.padding(top = 24.dp))
                            TextButton(onRamble) { Text("Ramble to start") }
                        }
                        weave -> weave(m.value, who, subject, sideways, onSubject = { subject = if (subject == it) "" else it }, onOpen = onOpen)
                        else -> thread(m.value, who, onOpen)
                    }
                }
            }
            item { Spacer(Modifier.height(24.dp)) }
        }
    }
}

@Composable
private fun ChipRow(content: @Composable () -> Unit) {
    Row(
        Modifier.padding(top = 8.dp).horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) { content() }
}

private fun meta(m: Memory, who: Who): String =
    "${timeOf(m.recordedAt)} · ${kindName(m.kind)}" + if (m.audienceKind == "owner_only") "" else " · ${who.audience(m)}"

/** The thread: memories in the order they were made, newest first, under a label for each day. */
private fun LazyListScope.thread(memories: List<Memory>, who: Who, onOpen: (String) -> Unit) {
    var day = ""
    memories.forEach { m ->
        val d = dayOf(m.recordedAt)
        if (d != day) {
            day = d
            item(key = "day $d ${m.id}") { SectionHeader(d) }
        }
        item(key = m.id) { Knot(m, meta(m, who), { onOpen(m.id) }) }
    }
}

/**
 * The weave: rows are memories, columns are the people and agents they are about. A dyed cell marks where a
 * memory is about a subject, and its depth is the memory's strength. A bracket in the leading margin joins
 * memories that were built from, or replaced by, one another. The memory column stays put; subjects scroll sideways.
 */
private fun LazyListScope.weave(
    memories: List<Memory>,
    who: Who,
    subject: String,
    sideways: ScrollState,
    onSubject: (String) -> Unit,
    onOpen: (String) -> Unit,
) {
    val subjects = subjectsOf(memories)
    val shown = if (subject.isEmpty()) memories else memories.filter { subject in it.subjectIds }
    val links = brackets(shown)
    val label = { id: String -> if (id == who.me.id) "You" else who.name(id) }

    if (subjects.isEmpty()) item {
        Muted(
            "No memory here says who it is about yet, so there are no columns. An agent names the people a memory is about when it consolidates.",
            Modifier.padding(top = 16.dp),
        )
    }
    if (links.lanes > 0) item {
        Muted("A bracket on the left joins memories that were built from, or replaced by, one another.", Modifier.padding(top = 16.dp))
    }
    if (subjects.isNotEmpty()) item(key = "weave head") {
        WeaveRow(subjects, sideways, marks = List(links.lanes) { null }, memory = {
            Text("Memory", Modifier.padding(start = 16.dp), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }) { id ->
            val on = subject == id
            Box(
                Modifier.fillMaxHeight().width(SubjectColumn).heightIn(min = 48.dp)
                    .clickable(onClickLabel = if (on) "Show every memory" else "Show only memories about ${who.name(id)}") { onSubject(id) }
                    .semantics { selected = on },
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label(id), maxLines = 1, overflow = TextOverflow.Ellipsis,
                    style = MaterialTheme.typography.labelMedium,
                    color = if (on) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
    itemsIndexed(shown, key = { _, m -> m.id }) { i, m ->
        val dye = LocalDyes.current.getValue(familyOf(m.kind))
        val line = MaterialTheme.colorScheme.outlineVariant
        val depth = strength(m)
        WeaveRow(subjects, sideways, links.marksAt(i), memory = {
            Knot(m, "${timeOf(m.recordedAt)} · ${kindName(m.kind)}", { onOpen(m.id) })
        }) { id ->
            val about = id in m.subjectIds
            Box(
                Modifier.fillMaxHeight().width(SubjectColumn)
                    .drawBehind { drawLine(line, Offset(size.width / 2, 0f), Offset(size.width / 2, size.height), 1.dp.toPx()) }
                    .then(
                        if (about) Modifier.clickable { onOpen("${m.id}#$id") }.semantics { contentDescription = "About ${who.name(id)}, strength $depth of 4" }
                        else Modifier.clearAndSetSemantics {},
                    ),
                contentAlignment = Alignment.Center,
            ) {
                if (about) WeaveCell(dye, depth, MaterialTheme.colorScheme.background)
            }
        }
    }
}

/** A cell of the weave: the memory's dye at the depth of its strength, with a full-dye border so a pale cell still shows. */
@Composable
private fun WeaveCell(dye: Color, depth: Int, paper: Color) {
    Box(
        Modifier.size(Cell).drawBehind {
            drawRect(paper)
            drawRect(dye.copy(alpha = depth / 4f))
            drawRect(dye, topLeft = Offset(0.5.dp.toPx(), 0.5.dp.toPx()), size = Size(size.width - 1.dp.toPx(), size.height - 1.dp.toPx()), style = Stroke(1.dp.toPx()))
        },
    )
}

/** One row of the weave: the bracket lanes, the memory, then a sideways-scrolling strip with one slot per subject. */
@Composable
private fun WeaveRow(
    subjects: List<String>,
    sideways: ScrollState,
    marks: List<LaneMark?>,
    memory: @Composable () -> Unit,
    slot: @Composable (subjectId: String) -> Unit,
) {
    val line = MaterialTheme.colorScheme.outline
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val strip: Dp = min(SubjectColumn * subjects.size, maxWidth * 0.45f)
        Row(Modifier.height(IntrinsicSize.Min), verticalAlignment = Alignment.CenterVertically) {
            marks.forEach { mark ->
                Box(Modifier.width(Lane).fillMaxHeight().drawBehind { if (mark != null) bracket(mark, line) })
            }
            Box(Modifier.weight(1f)) { memory() }
            Row(Modifier.width(strip).fillMaxHeight().horizontalScroll(sideways)) {
                subjects.forEach { slot(it) }
            }
        }
    }
}

/** A hairline bracket: it runs down its lane, and turns in toward each memory it joins. */
private fun DrawScope.bracket(mark: LaneMark, colour: Color) {
    val w = 1.dp.toPx()
    val x = w / 2
    val mid = size.height / 2
    val from = if (mark.part == LanePart.First) mid else 0f
    val to = if (mark.part == LanePart.Last) mid else size.height
    drawLine(colour, Offset(x, from), Offset(x, to), w)
    if (mark.tie) drawLine(colour, Offset(x, mid), Offset(size.width, mid), w)
}
