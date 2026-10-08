package tech.perseusoft.astral

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import tech.perseusoft.astral.layout.AstralWindowScope
import tech.perseusoft.astral.ui.shell.AstralShell
import tech.perseusoft.astral.ui.shell.AstralViewModel
import tech.perseusoft.astral.ui.theme.AstralTheme

/**
 * The single activity.
 *
 * Single on purpose, and it is the large-screen decision this module makes
 * explicitly rather than by default — see `apps/android/README.md`. The
 * alternative was `ActivityEmbedding`, which splits two activities side by side
 * on a large screen according to rules written in `res/xml/main_split_config.xml`.
 * It is the right tool for an existing multi-activity app that cannot be
 * rewritten, and the wrong one here: its split rules carry their own breakpoint
 * (`splitMinWidthDp`) in XML, which would mean the app had two independent
 * definitions of "wide enough for two panes" — one in a resource file the unit
 * tests cannot see, one in `LayoutPlanner`. That is the drift this module's
 * whole architecture is built to prevent, so the list-detail behaviour is done
 * in Compose, where `PanelLayout.columnsThatFit` is the only answer.
 *
 * The window insets are consumed once, here, so that the dp numbers
 * `AstralWindowScope` measures are the dp the content can actually use. Without
 * it the planner would be handed a height that includes the status bar and the
 * bottom navigation pill, and a 300dp row floor computed against that is a 300dp
 * floor that is really 240.
 */
class MainActivity : ComponentActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        val core = (application as AstralApplication).core

        setContent {
            AstralTheme {
                val vm: AstralViewModel = viewModel(factory = AstralViewModel.factory(core))
                val state by vm.state.collectAsStateWithLifecycle()

                AstralWindowScope(
                    modifier = Modifier
                        .windowInsetsPadding(WindowInsets.safeDrawing)
                        .consumeWindowInsets(WindowInsets.safeDrawing),
                ) { plan ->
                    AstralShell(
                        plan = plan,
                        state = state,
                        onPromptChange = vm::onPromptChange,
                        onSubmit = vm::submit,
                        onDismissPanel = vm::dismissPanel,
                    )
                }
            }
        }
    }
}
