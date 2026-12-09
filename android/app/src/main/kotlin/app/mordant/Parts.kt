// The parts every screen shares: the stitch, a memory in a thread, titles, and how dates are written.
package app.mordant

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

private fun fmt(f: DateTimeFormatter, at: Instant) = f.withZone(ZoneId.systemDefault()).format(at)
fun dayOf(at: Instant): String = fmt(DateTimeFormatter.ofLocalizedDate(FormatStyle.FULL), at)
fun timeOf(at: Instant): String = fmt(DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT), at)
fun whenOf(at: Instant): String = fmt(DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT), at)

/** Text runs no wider than this. On a wide screen the column is centred and the rest is paper. */
val Measure = 680.dp
val StitchWidth = 3.dp

/**
 * Draws a stitch down the leading edge: a hairline, and over it a length of thread in the memory's dye.
 * Solid for a current memory, dashed for one that is waiting, undyed for one that was replaced, pale for a faded one.
 */
fun Modifier.stitch(dye: Color, line: Color, status: String): Modifier = drawBehind {
    val w = StitchWidth.toPx()
    val x = if (layoutDirection == LayoutDirection.Rtl) size.width - w / 2 else w / 2
    val top = Offset(x, 0f)
    val foot = Offset(x, size.height)
    drawLine(line, top, foot, 1.dp.toPx())
    when (status) {
        "archived", "tombstoned" -> Unit
        "candidate" -> drawLine(dye, top, foot, w, pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 4.dp.toPx())))
        "faded" -> drawLine(dye.copy(alpha = 0.25f), top, foot, w)
        else -> drawLine(dye, top, foot, w)
    }
}

/** The 14dp length of thread that sits before a kind's name. Decoration: the name beside it carries the meaning. */
@Composable
fun LegendStitch(kind: String) {
    val dye = LocalDyes.current.getValue(familyOf(kind))
    Box(Modifier.size(width = StitchWidth, height = 14.dp).drawBehind { drawRect(dye) })
}

/** One memory in a thread: a stitch as tall as the memory, a meta line, then the memory itself. */
@Composable
fun Knot(m: Memory, meta: String, onClick: () -> Unit, modifier: Modifier = Modifier, dye: Color = LocalDyes.current.getValue(familyOf(m.kind))) =
    Knot(m.status, m.content, meta, onClick, modifier, dye)

/** A knot for anything that is a memory in a thread, whatever shape the server sent it in. */
@Composable
fun Knot(status: String, content: String, meta: String, onClick: () -> Unit, modifier: Modifier = Modifier, dye: Color) {
    val quiet = status == "archived" || status == "faded"
    Column(
        modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .heightIn(min = 48.dp)
            .stitch(dye, MaterialTheme.colorScheme.outlineVariant, status)
            .padding(start = 16.dp, top = 8.dp, end = 8.dp, bottom = 8.dp),
    ) {
        Text(
            if (status == "active") meta else "$meta · ${stateWord(status)}",
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Text(
            content,
            style = MaterialTheme.typography.bodyLarge.serif,
            color = if (quiet) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
            textDecoration = if (status == "archived") TextDecoration.LineThrough else null,
            maxLines = 3,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
fun ScreenTitle(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier.semantics { heading() }.padding(top = 24.dp, bottom = 8.dp), style = MaterialTheme.typography.headlineMedium.serif)
}

@Composable
fun SectionHeader(text: String, modifier: Modifier = Modifier) {
    Text(
        text,
        modifier.semantics { heading() }.padding(top = 24.dp, bottom = 8.dp),
        style = MaterialTheme.typography.titleSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

@Composable
fun Muted(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
fun ErrorText(text: String?, modifier: Modifier = Modifier) {
    if (!text.isNullOrEmpty()) Text(text, modifier.padding(vertical = 8.dp), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
}

/** The main button: ink fill, paper text. One to a screen. */
@Composable
fun MainButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    Button(
        onClick, modifier, enabled,
        colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.onSurface, contentColor = MaterialTheme.colorScheme.surface),
    ) { Text(text) }
}

/** Centres a column of content and keeps it within the measure. */
@Composable
fun Page(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Box(modifier.fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
        Box(Modifier.widthIn(max = Measure).fillMaxWidth().padding(horizontal = 16.dp)) { content() }
    }
}
