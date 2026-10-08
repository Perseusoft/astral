package tech.perseusoft.astral.layout

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import androidx.window.layout.WindowLayoutInfo
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf

/**
 * The bridge. The only file in `layout/` that imports `android.*`.
 *
 * Everything on the far side of it — [LayoutPlanner], [PanelLayout],
 * [LayoutPlan] — is pure Kotlin over integers, which is what makes a Fold in
 * tabletop posture something a unit test can assert rather than something that
 * needs a 1700-euro device on a desk. This file's whole job is to turn the two
 * things only Android can tell us (how big the box is, where the hinge is) into
 * those integers.
 */

/**
 * Measure the enclosing box, fold the current hinge into it, and hand the
 * resulting [LayoutPlan] to [content].
 *
 * Measured with [BoxWithConstraints] rather than
 * `calculateWindowSizeClass(activity)` on purpose. The activity's window is not
 * always the box content is laid out in — an Astral panel hosted inside a
 * tablet's list-detail right-hand pane is 400dp wide inside an 1100dp window,
 * and an activity-level size class would tell it to lay out as an expanded
 * surface. Measuring the actual container means this composable nests: a plan
 * inside a plan is just a smaller window, and the arithmetic does not care.
 *
 * Hinge bounds arrive in *window* coordinates, so they are translated by this
 * composable's own position in the window before being handed to the planner.
 * Without that translation a nested usage would place the forbidden zone at the
 * wrong offset, which is worse than not knowing about it at all.
 */
@Composable
fun AstralWindowScope(
    modifier: Modifier = Modifier,
    folds: List<Hinge> = rememberHinges(),
    content: @Composable (LayoutPlan) -> Unit,
) {
    var originXDp by remember { mutableStateOf(0) }
    var originYDp by remember { mutableStateOf(0) }
    val density = LocalDensity.current

    BoxWithConstraints(
        modifier = modifier
            .fillMaxSize()
            .onGloballyPositioned { coords ->
                val pos = coords.positionInWindow()
                with(density) {
                    originXDp = pos.x.toDp().value.toInt()
                    originYDp = pos.y.toDp().value.toInt()
                }
            },
    ) {
        val geometry = WindowGeometry(
            widthDp = maxWidth.value.toInt(),
            heightDp = maxHeight.value.toInt(),
            folds = folds.map { hinge ->
                hinge.copy(
                    bounds = hinge.bounds.copy(
                        x = hinge.bounds.x - originXDp,
                        y = hinge.bounds.y - originYDp,
                    ),
                )
            },
        )
        content(LayoutPlanner.plan(geometry))
    }
}

/**
 * The current folding features, in dp, recomputed whenever the device moves.
 *
 * `WindowInfoTracker` emits on every posture change, including ones that are not
 * configuration changes — a Fold going from HALF_OPENED to FLAT at the same
 * window size emits here and changes nothing in `Configuration`. An app that
 * only listened to configuration changes would keep drawing a book layout on a
 * device the user has flattened out.
 */
@Composable
fun rememberHinges(): List<Hinge> {
    val context = LocalContext.current
    val density = LocalDensity.current
    val activity = remember(context) { context.findActivity() }
    val flow: Flow<WindowLayoutInfo> = remember(activity) {
        if (activity == null) {
            // Previews and @Composable unit hosts have no Activity. A preview
            // that wants a hinge passes one to `AstralWindowScope` directly.
            flowOf(EMPTY_LAYOUT_INFO)
        } else {
            WindowInfoTracker.getOrCreate(activity).windowLayoutInfo(activity)
        }
    }
    val info by flow.collectAsStateWithLifecycle(initialValue = EMPTY_LAYOUT_INFO)
    return remember(info, density) {
        info.displayFeatures
            .filterIsInstance<FoldingFeature>()
            .map { it.toHinge(pxPerDp = density.density) }
    }
}

private val EMPTY_LAYOUT_INFO = WindowLayoutInfo(emptyList())

internal fun FoldingFeature.toHinge(pxPerDp: Float): Hinge = Hinge(
    bounds = DpBox.ofEdges(
        left = (bounds.left / pxPerDp).toInt(),
        top = (bounds.top / pxPerDp).toInt(),
        right = (bounds.right / pxPerDp).toInt(),
        bottom = (bounds.bottom / pxPerDp).toInt(),
    ),
    orientation = when (orientation) {
        FoldingFeature.Orientation.VERTICAL -> HingeOrientation.VERTICAL
        else -> HingeOrientation.HORIZONTAL
    },
    state = when (state) {
        FoldingFeature.State.HALF_OPENED -> HingeState.HALF_OPENED
        else -> HingeState.FLAT
    },
    isSeparating = isSeparating,
)

internal tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}
