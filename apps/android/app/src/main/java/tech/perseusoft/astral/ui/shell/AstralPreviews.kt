package tech.perseusoft.astral.ui.shell

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import tech.perseusoft.astral.core.StubAstralCore
import tech.perseusoft.astral.layout.LayoutPlanner
import tech.perseusoft.astral.layout.WindowGeometry
import tech.perseusoft.astral.layout.Windows
import tech.perseusoft.astral.ui.theme.AstralTheme

/**
 * The breakpoints, drawn.
 *
 * Each preview hands [AstralShell] a plan built from a window size typed in by
 * hand, exactly as the unit tests do, and renders it in a `Box` of that size.
 * That is deliberately *not* `@Preview(device = Devices.FOLDABLE)`: the device
 * presets give you a window size and no `FoldingFeature`, so a foldable preview
 * drawn that way shows a wide flat window and tells you nothing about the two
 * postures that actually matter. Supplying the geometry means the previews show
 * the same thing the tests assert.
 *
 * The windows come from the same [Windows] fixtures the tests use, so a preview
 * and an assertion can never disagree about what a Fold is.
 */

@Preview(name = "Phone 360", widthDp = 360, heightDp = 800)
@Composable
private fun PreviewPhone360() = PreviewShell(Windows.Phone360)

@Preview(name = "Phone 412", widthDp = 412, heightDp = 915)
@Composable
private fun PreviewPixel9() = PreviewShell(Windows.Pixel9)

@Preview(name = "Phone 360 light", widthDp = 360, heightDp = 800)
@Composable
private fun PreviewPhoneLight() = PreviewShell(Windows.Phone360, darkTheme = false)

@Preview(name = "Split-screen 320", widthDp = 320, heightDp = 800)
@Composable
private fun PreviewSplitScreen() = PreviewShell(Windows.SplitScreen320)

@Preview(name = "Phablet 600", widthDp = 600, heightDp = 960)
@Composable
private fun PreviewPhablet() = PreviewShell(Windows.Phablet600)

@Preview(name = "Tablet 840 (two columns)", widthDp = 840, heightDp = 1200)
@Composable
private fun PreviewTablet840() = PreviewShell(Windows.Tablet840, panelCount = 2)

@Preview(name = "Tablet 1280 landscape (three columns)", widthDp = 1280, heightDp = 800)
@Composable
private fun PreviewTabletLandscape() = PreviewShell(Windows.GalaxyTabS9, panelCount = 3)

@Preview(name = "Desktop 1440 (drawer)", widthDp = 1440, heightDp = 900)
@Composable
private fun PreviewDesktop() = PreviewShell(Windows.Desktop1440, panelCount = 3)

@Preview(name = "Fold closed 374", widthDp = 374, heightDp = 882)
@Composable
private fun PreviewFoldClosed() = PreviewShell(Windows.FoldClosed)

@Preview(name = "Fold open flat 674", widthDp = 674, heightDp = 842)
@Composable
private fun PreviewFoldFlat() = PreviewShell(Windows.FoldOpenFlat)

@Preview(name = "Fold BOOK posture", widthDp = 674, heightDp = 842)
@Composable
private fun PreviewFoldBook() = PreviewShell(Windows.FoldBook, panelCount = 2)

@Preview(name = "Fold BOOK posture light", widthDp = 674, heightDp = 842)
@Composable
private fun PreviewFoldBookLight() = PreviewShell(Windows.FoldBook, panelCount = 2, darkTheme = false)

@Preview(name = "Fold TABLETOP posture", widthDp = 674, heightDp = 842)
@Composable
private fun PreviewFoldTabletop() = PreviewShell(Windows.FoldTabletop, panelCount = 1)

/**
 * Large text, on the narrowest window.
 *
 * The worst case for every accessibility claim in this module at once: 320dp of
 * width and text at 200%. If a label truncates or a touch target collapses, it
 * shows here first.
 */
@Preview(name = "Split-screen at 200% text", widthDp = 320, heightDp = 800, fontScale = 2.0f)
@Composable
private fun PreviewLargeText() = PreviewShell(Windows.SplitScreen320)

@Composable
private fun PreviewShell(
    geometry: WindowGeometry,
    panelCount: Int = 1,
    darkTheme: Boolean = true,
) {
    AstralTheme(darkTheme = darkTheme) {
        Box(Modifier.size(geometry.widthDp.dp, geometry.heightDp.dp)) {
            AstralShell(
                plan = LayoutPlanner.plan(geometry),
                state = previewState(panelCount),
                onPromptChange = {},
                onSubmit = {},
                onDismissPanel = {},
            )
        }
    }
}

/** Preview content, from the same fixtures the stub core serves at runtime. */
private fun previewState(panelCount: Int): AstralUiState {
    val services = StubAstralCore.FIXTURE_MANIFESTS
    val panels = (0 until panelCount).map { i ->
        val manifest = services[i % services.size]
        PanelState(
            id = "preview-$i",
            service = manifest.displayName,
            action = manifest.actions.first().name,
            objects = StubAstralCore.FIXTURE_OBJECTS[manifest.service].orEmpty(),
        )
    }
    return AstralUiState(panels = panels, prompt = "")
}
