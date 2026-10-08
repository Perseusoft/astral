package tech.perseusoft.astral.ui.panels

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import tech.perseusoft.astral.core.UadpObject
import tech.perseusoft.astral.ui.shell.PanelState
import tech.perseusoft.astral.ui.theme.AstralDimens
import tech.perseusoft.astral.ui.theme.AstralMonoStyle
import tech.perseusoft.astral.ui.theme.AstralTheme

/**
 * One service's answer.
 *
 * Knows nothing about where it is. It fills whatever box it is given, which is
 * what lets the same composable be a full-width card on a 360dp phone, one of
 * three tiles on a tablet and one page of a book-posture Fold with no branch
 * anywhere in this file. The decision about which of those is happening was
 * made once, in `LayoutPlanner`.
 *
 * This is the scaffold's one renderer. The desktop has a Solid.js component per
 * UADP schema type (`packages/uadp-renderer`); the Android equivalent is a
 * `@Composable` per type, keyed off [UadpObject.uadpType], and this is the
 * graceful-degradation fallback all of them fall back to — the one that renders
 * only the base fields every UADP object is guaranteed to carry.
 */
@Composable
fun UadpPanel(
    panel: PanelState,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = AstralTheme.colors
    Column(
        modifier = modifier
            .shadow(AstralDimens.panelElevation, RoundedCornerShape(AstralDimens.panelCorner))
            .clip(RoundedCornerShape(AstralDimens.panelCorner))
            .background(colors.panelBg)
            .border(1.dp, colors.borderDefault, RoundedCornerShape(AstralDimens.panelCorner)),
    ) {
        PanelHeader(panel, onDismiss)

        when {
            panel.error != null -> Text(
                text = panel.error,
                style = MaterialTheme.typography.bodyMedium,
                color = colors.red,
                modifier = Modifier.padding(AstralDimens.panelPadding),
            )

            panel.objects.isEmpty() -> Text(
                text = "Nothing to show.",
                style = MaterialTheme.typography.bodyMedium,
                color = colors.textMuted,
                modifier = Modifier.padding(AstralDimens.panelPadding),
            )

            else -> LazyColumn(
                modifier = Modifier.fillMaxWidth(),
                contentPadding = PaddingValues(
                    horizontal = AstralDimens.panelPadding,
                    vertical = 8.dp,
                ),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                items(panel.objects, key = { it.id }) { obj -> UadpRow(obj) }
            }
        }
    }
}

@Composable
private fun PanelHeader(panel: PanelState, onDismiss: () -> Unit) {
    val colors = AstralTheme.colors
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(colors.surface1)
            .padding(start = AstralDimens.panelPadding, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f).padding(vertical = 8.dp)) {
            Text(
                text = panel.service,
                style = MaterialTheme.typography.titleMedium,
                color = colors.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = if (panel.isDerived) "${panel.action} · derived" else panel.action,
                style = AstralMonoStyle,
                // A derived answer is a guess, and it says so in the one place a
                // user looks before trusting a number. Presenting prism output
                // as first-class UADP is how a user comes to rely on data that
                // should be provisional.
                color = if (panel.isDerived) colors.amber else colors.textMuted,
                maxLines = 1,
            )
        }
        IconButton(
            onClick = onDismiss,
            // 20dp icon, 48dp target. The icon is what you see and the target is
            // what you hit, and they are not the same number.
            modifier = Modifier.sizeIn(
                minWidth = AstralDimens.minTouchTarget,
                minHeight = AstralDimens.minTouchTarget,
            ),
        ) {
            Icon(
                imageVector = Icons.Filled.Close,
                contentDescription = "Close the ${panel.service} panel",
                tint = colors.textSecondary,
                modifier = Modifier.size(AstralDimens.iconSmall),
            )
        }
    }
}

/**
 * One UADP object, rendered from its guaranteed base fields only.
 *
 * `uadp_type`, `id`, `ts`, `label` and `ext` are the five fields the protocol
 * promises on every object (`docs/UADP_Flexibility.md`), so a row built from
 * those cannot fail to render whatever a service sends — which is what graceful
 * degradation means in practice. Anything richer belongs in a type-specific
 * composable that falls back to this one.
 */
@Composable
private fun UadpRow(obj: UadpObject) {
    val colors = AstralTheme.colors
    val amount = obj.ext["amount"]
    // One semantics node per row rather than three. A screen reader reading
    // "Pago tarjeta Mercadona", "uadp colon transaction", "minus 42.17" as
    // three separate stops makes a list of ten rows thirty swipes.
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .sizeIn(minHeight = AstralDimens.minTouchTarget)
            .padding(vertical = 8.dp)
            .clearAndSetSemantics {
                contentDescription = buildString {
                    append(obj.label)
                    amount?.let { append(". ${obj.ext["currency"] ?: ""} $it") }
                }
            },
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(
            text = obj.label,
            style = MaterialTheme.typography.bodyLarge,
            color = colors.textPrimary,
            // No maxLines. The text scales with the user's font-size setting and
            // the row grows to fit it; clamping to two lines would silently
            // truncate content at 200% font scale, which is the point at which
            // truncation hurts most.
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                text = obj.uadpType,
                style = AstralMonoStyle,
                color = colors.textGhost,
            )
            if (amount != null) {
                Text(
                    text = "${obj.ext["currency"] ?: ""} $amount",
                    style = AstralMonoStyle,
                    fontWeight = FontWeight.SemiBold,
                    color = if (amount.startsWith("-")) colors.red else colors.green,
                )
            }
        }
    }
}

/** A placeholder tile for a pane with nothing in it yet. */
@Composable
fun EmptyPane(modifier: Modifier = Modifier, hint: String) {
    val colors = AstralTheme.colors
    Box(
        modifier = modifier
            .shadow(AstralDimens.panelElevation, RoundedCornerShape(AstralDimens.panelCorner))
            .clip(RoundedCornerShape(AstralDimens.panelCorner))
            .border(1.dp, colors.borderSubtle, RoundedCornerShape(AstralDimens.panelCorner))
            .padding(AstralDimens.panelPadding),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = hint,
            style = MaterialTheme.typography.bodyMedium,
            color = colors.textMuted,
        )
    }
}
