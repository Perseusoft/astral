package tech.perseusoft.astral

import java.io.File
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/**
 * The rule, enforced rather than documented.
 *
 * The brief for this module was explicit: *device class is an output of
 * measuring the current window, never an input*, and if a composable ends up
 * with `when (deviceType)` at the top of it then the architecture is wrong. A
 * comment saying so is a comment somebody will contradict in six months while
 * fixing a bug on a tablet. This test fails the build instead.
 *
 * It reads the source tree, which is unusual for a unit test and is the only
 * way to assert a property *about* the code rather than about its behaviour. The
 * JVM unit-test working directory is the Gradle module, so `src/main` is right
 * there.
 */
class ArchitectureTest {

    /**
     * Prose, not code.
     *
     * Every rule below skips these. The first version of this test did not, and
     * it failed on the KDoc in `LayoutPlanner` that quotes
     * `if (isTablet) TwoPane() else OnePane()` in order to explain why it is
     * forbidden. A lint rule that cannot be written about must be obeyed from
     * memory, which defeats the point of having it.
     */
    private val String.isComment: Boolean
        get() = trimStart().let {
            it.startsWith("*") || it.startsWith("//") || it.startsWith("/*")
        }

    private val mainSources: List<File> by lazy {
        File("src/main/java").walkTopDown().filter { it.isFile && it.extension == "kt" }.toList()
    }

    @Test
    fun `the source tree is where this test thinks it is`() {
        // Guards against the test silently passing because it found no files.
        assertTrue("found no Kotlin sources", mainSources.size > 10)
    }

    @Test
    fun `no device names anywhere in the source`() {
        // Each of these is a question that cannot be answered correctly, because
        // none of them is a property of the window the app is laid out in.
        val banned = listOf(
            "isTablet", "isPhone", "DeviceType", "deviceType",
            "isFoldable", "isLargeScreen", "Build.MODEL", "Build.DEVICE",
            "smallestScreenWidthDp", "sw600dp", "sw720dp",
        )
        val offences = mainSources.flatMap { file ->
            file.readLines().withIndex().filterNot { it.value.isComment }.mapNotNull { (i, line) ->
                val hit = banned.firstOrNull { line.contains(it) }
                hit?.let { "${file.path}:${i + 1} contains '$it': ${line.trim()}" }
            }
        }
        if (offences.isNotEmpty()) {
            fail(
                "Device identity is not a layout input. Measure the window and read\n" +
                    "the LayoutPlan instead.\n  " + offences.joinToString("\n  "),
            )
        }
    }

    @Test
    fun `only the planner and the size class own the breakpoint numbers`() {
        // A bare comparison against 600 or 840 outside AstralSizeClass is a
        // second, invisible definition of "wide enough". There is one, and it
        // lives in AstralSizeClass.
        val allowed = setOf("AstralSizeClass.kt")
        val pattern = Regex("""[<>]=?\s*(600|840|480|900)\b""")
        val offences = mainSources
            .filter { it.name !in allowed }
            .flatMap { file ->
                file.readLines().withIndex().mapNotNull { (i, line) ->
                    if (line.isComment) {
                        null
                    } else {
                        pattern.find(line)?.let { "${file.path}:${i + 1}: ${line.trim()}" }
                    }
                }
            }
        if (offences.isNotEmpty()) {
            fail(
                "Breakpoint comparisons belong in AstralSizeClass.\n  " +
                    offences.joinToString("\n  "),
            )
        }
    }

    @Test
    fun `the layout engine stays free of Android imports apart from its bridge`() {
        // This is what keeps every layout decision assertable on the JVM. The
        // bridge is allowed to import Android; nothing else in the package is.
        val bridge = "WindowGeometryAndroid.kt"
        val offences = mainSources
            .filter { it.path.contains("/layout/") && it.name != bridge }
            .flatMap { file ->
                file.readLines()
                    .filter { it.startsWith("import android") || it.startsWith("import androidx") }
                    .map { "${file.path}: $it" }
            }
        if (offences.isNotEmpty()) {
            fail(
                "layout/ is pure Kotlin so its tests need no device. Put the\n" +
                    "Android dependency in $bridge.\n  " + offences.joinToString("\n  "),
            )
        }
    }

    @Test
    fun `no composable branches on posture`() {
        // The planner emits rectangles; the UI puts content in rectangles. A
        // `when (posture)` in a composable means a layout decision escaped the
        // one pure function that is supposed to make all of them.
        val offences = mainSources
            .filter { it.path.contains("/ui/") }
            .flatMap { file ->
                file.readLines().withIndex().mapNotNull { (i, line) ->
                    if (line.isComment) {
                        null
                    } else if (Regex("""when\s*\(\s*\w*\.?posture""", RegexOption.IGNORE_CASE).containsMatchIn(line)) {
                        "${file.path}:${i + 1}: ${line.trim()}"
                    } else {
                        null
                    }
                }
            }
        if (offences.isNotEmpty()) {
            fail("Posture is the planner's business.\n  " + offences.joinToString("\n  "))
        }
    }

    @Test
    fun `text sizes are sp and never dp`() {
        // dp text does not scale with the user's font-size preference, which
        // makes it text a low-vision user cannot read. Retrofitting this is
        // expensive; failing the build is not.
        val offences = mainSources.flatMap { file ->
            file.readLines().withIndex().mapNotNull { (i, line) ->
                if (Regex("""(fontSize|lineHeight|letterSpacing)\s*=\s*[\w.()\-]*\.dp""").containsMatchIn(line)) {
                    "${file.path}:${i + 1}: ${line.trim()}"
                } else {
                    null
                }
            }
        }
        if (offences.isNotEmpty()) {
            fail("Text metrics must be sp so they scale.\n  " + offences.joinToString("\n  "))
        }
    }
}
