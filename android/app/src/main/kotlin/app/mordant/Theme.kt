// The design language on Android (docs/design.md): a fixed colour scheme from the tokens, and the five dyes.
package app.mordant

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily

/** The dye of each family of memory. A dye colours thread only: a stitch, or a cell of the weave. */
val LocalDyes = staticCompositionLocalOf<Map<Family, Color>> { error("MordantTheme is missing") }

/** Memory text and titles are set in the system serif. */
val TextStyle.serif: TextStyle get() = copy(fontFamily = FontFamily.Serif)

@Composable
fun MordantTheme(content: @Composable () -> Unit) {
    val paper = colorResource(R.color.mordant_paper)
    val raised = colorResource(R.color.mordant_raised)
    val line = colorResource(R.color.mordant_line)
    val ink = colorResource(R.color.mordant_ink)
    val muted = colorResource(R.color.mordant_muted)
    val accent = colorResource(R.color.mordant_accent)
    val accentLow = colorResource(R.color.mordant_accent_low)
    val accentHigh = colorResource(R.color.mordant_accent_high)
    val onAccent = colorResource(R.color.mordant_on_accent)
    val bad = colorResource(R.color.mordant_bad)

    // Dynamic colour is off on purpose: a palette from the wallpaper would sit beside the dyes and blur what they mean.
    val scheme = (if (isSystemInDarkTheme()) darkColorScheme() else lightColorScheme()).copy(
        primary = accent, onPrimary = onAccent, primaryContainer = accentLow, onPrimaryContainer = accentHigh,
        secondary = muted, onSecondary = paper, secondaryContainer = accentLow, onSecondaryContainer = accentHigh,
        tertiary = accent, onTertiary = onAccent, tertiaryContainer = accentLow, onTertiaryContainer = accentHigh,
        background = paper, onBackground = ink, surface = paper, onSurface = ink,
        surfaceVariant = raised, onSurfaceVariant = muted, outline = muted, outlineVariant = line,
        surfaceDim = paper, surfaceBright = paper, surfaceTint = ink,
        surfaceContainerLowest = raised, surfaceContainerLow = raised, surfaceContainer = raised,
        surfaceContainerHigh = raised, surfaceContainerHighest = raised,
        inverseSurface = ink, inverseOnSurface = paper, inversePrimary = paper,
        error = bad, onError = paper, errorContainer = raised, onErrorContainer = bad,
    )
    val dyes = mapOf(
        Family.Experience to colorResource(R.color.mordant_experience),
        Family.Knowledge to colorResource(R.color.mordant_knowledge),
        Family.Capability to colorResource(R.color.mordant_capability),
        Family.Self to colorResource(R.color.mordant_self),
        Family.Future to colorResource(R.color.mordant_future),
    )
    CompositionLocalProvider(LocalDyes provides dyes) {
        MaterialTheme(colorScheme = scheme, content = content)
    }
}
