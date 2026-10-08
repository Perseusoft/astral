package tech.perseusoft.astral.ui.shell

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import tech.perseusoft.astral.core.AstralCore
import tech.perseusoft.astral.core.CoreFailure
import tech.perseusoft.astral.core.CoreResult
import tech.perseusoft.astral.core.UadpObject

/**
 * One answer from one service, as the canvas holds it.
 *
 * `id` is stable across a fold: it comes from the service and the turn, not from
 * a list index, so a panel that exists before the user unfolds the device is the
 * same panel afterwards and keeps its scroll position.
 */
data class PanelState(
    val id: String,
    val service: String,
    val action: String,
    val objects: List<UadpObject>,
    val isDerived: Boolean = false,
    val error: String? = null,
)

data class AstralUiState(
    val prompt: String = "",
    val isBusy: Boolean = false,
    val panels: List<PanelState> = emptyList(),
    val transcript: List<String> = emptyList(),
    val selectedPanelId: String? = null,
)

/**
 * The app's state, held where a configuration change cannot reach it.
 *
 * This is the other half of surviving a fold, and the half that is easy to get
 * wrong. `MainActivity` declares `android:configChanges` for the screen-size and
 * layout attributes, so unfolding a device normally does *not* recreate it. But
 * "normally" is doing a lot of work in that sentence: a locale change, a dark-
 * mode switch, a density change from a desktop-mode dock, a developer-options
 * toggle, or low-memory process death will all recreate it anyway, and one of
 * those happening mid-session must not drop the user's place.
 *
 * So both mechanisms are used and neither is trusted alone:
 *
 *  * `configChanges` means the common case (fold, unfold, rotate, enter
 *    split-screen) is not a recreation at all, and the Compose tree simply
 *    remeasures. Nothing is lost because nothing restarted.
 *  * This [ViewModel] survives the recreations that do happen, because it is
 *    scoped to the activity's `ViewModelStore` and not to the activity
 *    instance. Panels, transcript and the half-typed prompt all live here
 *    rather than in `remember`.
 *
 * The one thing this does not yet survive is process death, which needs
 * `SavedStateHandle` (and, for the panel bodies, a cache in the shared core
 * rather than in Kotlin). Stated as the gap it is.
 */
class AstralViewModel(private val core: AstralCore) : ViewModel() {

    private val _state = MutableStateFlow(AstralUiState())
    val state: StateFlow<AstralUiState> = _state.asStateFlow()

    fun onPromptChange(value: String) = _state.update { it.copy(prompt = value) }

    fun onSelectPanel(id: String?) = _state.update { it.copy(selectedPanelId = id) }

    fun dismissPanel(id: String) = _state.update { s ->
        s.copy(
            panels = s.panels.filterNot { it.id == id },
            selectedPanelId = s.selectedPanelId.takeIf { it != id },
        )
    }

    /**
     * Run the prompt.
     *
     * The stub core does no intent detection, so this scaffold stands in for it
     * with the crudest possible routing: name a known service in the prompt and
     * you get that service, name none and you get all of them. It is deliberately
     * not a fake agent loop. When the real core lands, the agent decides which
     * actions to call and this method forwards the prompt; the panel-arrival
     * path below is already the one that will be used, which is the part worth
     * having built.
     */
    fun submit() {
        val prompt = _state.value.prompt.trim()
        if (prompt.isEmpty() || _state.value.isBusy) return
        _state.update {
            it.copy(prompt = "", isBusy = true, transcript = it.transcript + prompt)
        }
        viewModelScope.launch {
            val manifests = core.knownServices().getOrNull().orEmpty()
            val targets = manifests
                .filter { prompt.contains(it.service, ignoreCase = true) }
                .ifEmpty { manifests }

            val arrived = targets.map { manifest ->
                val action = manifest.actions.firstOrNull()?.name ?: "read"
                when (val r = core.fetch(manifest.service, action)) {
                    is CoreResult.Success -> PanelState(
                        id = "${manifest.service}:$action:${System.nanoTime()}",
                        service = manifest.displayName,
                        action = action,
                        objects = r.value.objects,
                        isDerived = manifest.isDerived,
                    )
                    is CoreResult.Failure -> PanelState(
                        id = "${manifest.service}:$action:${System.nanoTime()}",
                        service = manifest.displayName,
                        action = action,
                        objects = emptyList(),
                        error = r.cause.describe(),
                    )
                }
            }
            _state.update { it.copy(isBusy = false, panels = arrived) }
        }
    }

    companion object {
        fun factory(core: AstralCore) = object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T =
                AstralViewModel(core) as T
        }
    }
}

/**
 * A failure, said in words a user can act on.
 *
 * Each branch is here because the UI's response differs, which is the reason
 * [CoreFailure] is a sealed hierarchy and not a string in the first place.
 */
fun CoreFailure.describe(): String = when (this) {
    is CoreFailure.Unreachable -> "Could not reach the service. $detail"
    is CoreFailure.Unauthorized -> "$service rejected the token. Sign in again."
    is CoreFailure.NotUadp -> "$origin does not speak UADP. Astral can read the page instead."
    is CoreFailure.Malformed -> "The service answered with something Astral does not understand. $detail"
    is CoreFailure.NoSecret -> "No key configured for $scope/$key."
    is CoreFailure.Internal -> "Something went wrong. $detail"
}
