package tech.perseusoft.astral.ui.shell

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
// Auto-mirrored, because a chat bubble and a send arrow both point in the
// reading direction and both must flip in an RTL locale — the same reason
// `place` uses `offset` and not `absoluteOffset`.
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Hub
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import tech.perseusoft.astral.layout.DpBox
import tech.perseusoft.astral.layout.LayoutPlan
import tech.perseusoft.astral.layout.NavigationKind
import tech.perseusoft.astral.layout.Pane
import tech.perseusoft.astral.ui.panels.EmptyPane
import tech.perseusoft.astral.ui.panels.UadpPanel
import tech.perseusoft.astral.ui.theme.AstralDimens
import tech.perseusoft.astral.ui.theme.AstralTheme

/**
 * The app, laid out.
 *
 * Grep this file for `Posture`, for `isTablet`, for a `when` on a device, for a
 * comparison against 600. There are none, and that is the deliverable. The
 * planner has already turned the measured window into a list of rectangles in
 * window coordinates; this composable's whole job is to put content in
 * rectangles. A 360dp phone, a split-screen tablet and a Fold held open like a
 * book differ here only in how many rectangles arrive and where they are.
 *
 * Rectangles are placed with [place], an absolute offset plus an exact size,
 * rather than with nested `Row`/`Column`. That is unusual in Compose and it is
 * the right call for exactly one reason: a hinge is not a flex gap. A `Row` with
 * a `Spacer` across the fold has to be told the spacer's width, which means the
 * hinge arithmetic ends up split between the planner and the composable, and
 * the half that lives in the composable is the half no test can read. Placing
 * the planner's own rectangles keeps all of it in one pure function.
 */
@Composable
fun AstralShell(
    plan: LayoutPlan,
    state: AstralUiState,
    onPromptChange: (String) -> Unit,
    onSubmit: () -> Unit,
    onDismissPanel: (String) -> Unit,
) {
    val colors = AstralTheme.colors

    // rememberSaveable, not remember: this is the one piece of UI-local state
    // that is not in the ViewModel, and it has to survive the activity
    // recreations the ViewModel exists to outlive but `remember` does not.
    var selectedTab by rememberSaveable { mutableIntStateOf(0) }

    Box(modifier = Modifier.fillMaxSize().background(colors.bg)) {

        val cells = plan.arrivalCells(state.panels.size.coerceAtLeast(1))

        // Panels, one per cell the planner produced. The zip is the whole
        // placement logic: cells come back already clear of the hinge and of
        // the app's own chrome.
        state.panels.zip(cells).forEach { (panel, cell) ->
            Box(modifier = Modifier.place(cell)) {
                UadpPanel(
                    panel = panel,
                    onDismiss = { onDismissPanel(panel.id) },
                    modifier = Modifier.fillMaxSize(),
                )
            }
        }

        if (state.panels.isEmpty()) {
            cells.firstOrNull()?.let { cell ->
                Box(modifier = Modifier.place(cell)) {
                    EmptyPane(
                        modifier = Modifier.fillMaxSize(),
                        hint = PaneHint(plan),
                    )
                }
            }
        }

        // Navigation, in the pane and at the thickness the planner chose.
        Box(modifier = Modifier.place(plan.navigationBounds())) {
            AstralNavigation(
                kind = plan.navigation,
                selected = selectedTab,
                onSelect = { selectedTab = it },
            )
        }

        Box(modifier = Modifier.place(plan.composerBounds())) {
            Composer(
                value = state.prompt,
                isBusy = state.isBusy,
                onChange = onPromptChange,
                onSubmit = onSubmit,
            )
        }

        // The hinge, drawn as nothing. Reserved rather than painted: the point
        // is that no content is here, and a visible divider across a continuous
        // display would be inventing a seam the user cannot see.
        plan.forbiddenZones.forEach { zone ->
            Box(modifier = Modifier.place(zone))
        }
    }
}

/**
 * Put a composable exactly where the planner said.
 *
 * `offset` rather than `absoluteOffset` so that a right-to-left locale mirrors
 * the whole layout, which is correct: a book-posture Fold read in Arabic has its
 * first page on the right.
 */
private fun Modifier.place(box: DpBox): Modifier =
    this.offset(x = box.x.dp, y = box.y.dp).size(width = box.width.dp, height = box.height.dp)

/**
 * What an empty pane says about itself.
 *
 * Reads the plan rather than the device, and says the useful thing: how many
 * answers will fit here. A user who asks for three services on a 360dp phone
 * and gets one panel should be able to find out why without guessing.
 */
@Composable
private fun PaneHint(plan: LayoutPlan): String {
    val columns = plan.totalColumns
    return when {
        columns == 1 -> "Ask Astral something. One answer fits here at this size."
        else -> "Ask Astral something. $columns answers fit side by side here."
    }
}

private data class Destination(val label: String, val icon: ImageVector)

private val Destinations = listOf(
    Destination("Chat", Icons.AutoMirrored.Filled.Chat),
    Destination("Services", Icons.Filled.Hub),
    Destination("Settings", Icons.Filled.Settings),
)

/**
 * Bottom bar, rail or drawer — chosen upstream.
 *
 * The `when` here is on [NavigationKind], which is a *measured* value: it came
 * out of `AstralSizeClass.ofWidth(chromePane.width)`. That is the permitted
 * shape. `when (deviceType)` is not, because a device type cannot be measured
 * and so cannot be right.
 */
@Composable
private fun AstralNavigation(
    kind: NavigationKind,
    selected: Int,
    onSelect: (Int) -> Unit,
) {
    val colors = AstralTheme.colors
    when (kind) {
        NavigationKind.BOTTOM_BAR -> NavigationBar(containerColor = colors.surface1) {
            Destinations.forEachIndexed { i, d ->
                NavigationBarItem(
                    selected = selected == i,
                    onClick = { onSelect(i) },
                    icon = { Icon(d.icon, contentDescription = null) },
                    label = { Text(d.label, style = MaterialTheme.typography.labelSmall) },
                    // The icon carries no description because the label is
                    // already read; describing both makes every tab announce
                    // itself twice.
                    modifier = Modifier.semantics { contentDescription = d.label },
                )
            }
        }

        NavigationKind.RAIL -> NavigationRail(containerColor = colors.surface1) {
            Spacer(Modifier.size(AstralDimens.gap))
            Destinations.forEachIndexed { i, d ->
                NavigationRailItem(
                    selected = selected == i,
                    onClick = { onSelect(i) },
                    icon = { Icon(d.icon, contentDescription = null) },
                    label = { Text(d.label, style = MaterialTheme.typography.labelSmall) },
                    modifier = Modifier.semantics { contentDescription = d.label },
                )
            }
        }

        // A permanent drawer, hand-rolled rather than `PermanentNavigationDrawer`:
        // that component owns its own content area and would fight the absolute
        // placement this shell uses. At expanded width there is room for labels
        // beside icons, which is the entire difference from a rail.
        NavigationKind.DRAWER -> Column(
            modifier = Modifier
                .fillMaxSize()
                .background(colors.surface1)
                .padding(vertical = AstralDimens.gap),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text(
                text = "Astral",
                style = MaterialTheme.typography.titleLarge,
                color = colors.accentText,
                modifier = Modifier.padding(horizontal = AstralDimens.gap, vertical = 8.dp),
            )
            Destinations.forEachIndexed { i, d ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .sizeIn(minHeight = AstralDimens.minTouchTarget)
                        .padding(horizontal = 8.dp)
                        .background(
                            if (selected == i) colors.accentBg else Color.Transparent,
                            RoundedCornerShape(AstralDimens.controlCorner),
                        )
                        .semantics { contentDescription = d.label },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    IconButton(
                        onClick = { onSelect(i) },
                        modifier = Modifier.sizeIn(
                            minWidth = AstralDimens.minTouchTarget,
                            minHeight = AstralDimens.minTouchTarget,
                        ),
                    ) {
                        Icon(
                            d.icon,
                            contentDescription = null,
                            tint = if (selected == i) colors.accentText else colors.textSecondary,
                            modifier = Modifier.size(AstralDimens.iconMedium),
                        )
                    }
                    Text(
                        text = d.label,
                        style = MaterialTheme.typography.bodyLarge,
                        color = if (selected == i) colors.accentText else colors.textSecondary,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}

/** The one input in the app. Lives in the control pane when there is one. */
@Composable
private fun Composer(
    value: String,
    isBusy: Boolean,
    onChange: (String) -> Unit,
    onSubmit: () -> Unit,
) {
    val colors = AstralTheme.colors
    Row(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = AstralDimens.edge, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        OutlinedTextField(
            value = value,
            onValueChange = onChange,
            modifier = Modifier.weight(1f),
            placeholder = {
                Text("Ask Astral…", style = MaterialTheme.typography.bodyLarge)
            },
            textStyle = MaterialTheme.typography.bodyLarge,
            shape = RoundedCornerShape(AstralDimens.controlCorner),
            singleLine = true,
            // Without these the on-screen keyboard shows a newline key that a
            // single-line field swallows, and the prompt can only be sent by
            // reaching for the arrow. Running the app is how this was found:
            // typing a prompt and pressing enter did nothing at all.
            keyboardOptions = KeyboardOptions(
                capitalization = KeyboardCapitalization.Sentences,
                imeAction = ImeAction.Send,
            ),
            keyboardActions = KeyboardActions(onSend = { onSubmit() }),
        )
        if (isBusy) {
            // Occupies the button's exact footprint so the composer does not
            // reflow when a turn starts.
            Box(
                modifier = Modifier.size(AstralDimens.minTouchTarget),
                contentAlignment = Alignment.Center,
            ) {
                CircularProgressIndicator(
                    modifier = Modifier.size(AstralDimens.iconMedium),
                    color = colors.accent,
                    strokeWidth = 2.dp,
                )
            }
        } else {
            IconButton(
                onClick = onSubmit,
                enabled = value.isNotBlank(),
                modifier = Modifier.size(AstralDimens.minTouchTarget),
            ) {
                Icon(
                    imageVector = Icons.AutoMirrored.Filled.Send,
                    contentDescription = "Send the prompt to Astral",
                    tint = if (value.isBlank()) colors.textGhost else colors.accent,
                    modifier = Modifier.size(AstralDimens.iconMedium),
                )
            }
        }
    }
}

/** Reads a pane's own measurements, for anything that needs them inline. */
internal val Pane.debugLabel: String
    get() = "pane $index ${role.name.lowercase()} ${bounds.width}x${bounds.height}dp " +
        "${widthClass.name.lowercase()} ${columns}col"
