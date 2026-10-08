package tech.perseusoft.astral.core

import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The stub, asserted on the two properties that matter.
 *
 * Not its fixture contents — those are allowed to change freely. What is
 * asserted is that it honours the interface's contract, because when the real
 * core arrives these same assertions are the ones that should hold of it.
 */
class StubAstralCoreTest {

    private val core = StubAstralCore(latencyMs = 0)

    @Test
    fun `every object it invents is marked as a fixture`() = runTest {
        // So the UI can badge stubbed content, and so a demo cannot accidentally
        // present invented numbers as real ones.
        val response = (core.fetch("ledger", "recent") as CoreResult.Success).value
        assertTrue(response.objects.isNotEmpty())
        response.objects.forEach { obj ->
            assertEquals("true", obj.ext[StubAstralCore.FIXTURE_MARKER])
        }
    }

    @Test
    fun `every object carries the base fields the protocol guarantees`() = runTest {
        // uadp_type, id, ts, label. A renderer built on only these cannot fail
        // to render whatever a service sends, which is what graceful degradation
        // means in practice.
        val services = (core.knownServices() as CoreResult.Success).value
        services.forEach { manifest ->
            val action = manifest.actions.first().name
            val r = core.fetch(manifest.service, action)
            val objects = (r as CoreResult.Success).value.objects
            objects.forEach { obj ->
                assertTrue(obj.uadpType.startsWith("uadp:"))
                assertTrue(obj.id.isNotBlank())
                assertTrue(obj.ts.isNotBlank())
                assertTrue(obj.label.isNotBlank())
            }
        }
    }

    @Test
    fun `an unknown origin comes back derived rather than failing`() = runTest {
        val manifest = (core.discover("https://news.example/story") as CoreResult.Success).value
        assertTrue(manifest.isDerived)
        // The derived path has to be the common one in the UI, not the exotic
        // one: most of the web does not publish a UADP manifest.
        assertNotNull(manifest.actions.firstOrNull())
    }

    @Test
    fun `a known origin comes back as first-class UADP`() = runTest {
        val manifest = (core.discover("https://ledger.example") as CoreResult.Success).value
        assertFalse(manifest.isDerived)
        assertEquals("ledger", manifest.service)
    }

    @Test
    fun `a secret can be written and probed but never read back`() = runTest {
        assertEquals(false, (core.hasSecret("byok", "groq") as CoreResult.Success).value)
        core.putSecret("byok", "groq", "gsk-not-a-real-key")
        assertEquals(true, (core.hasSecret("byok", "groq") as CoreResult.Success).value)
        assertEquals(listOf("groq"), (core.secretKeys("byok") as CoreResult.Success).value)

        // There is no `getSecret` to call. The interface has no such method, and
        // this test exists so that adding one is a visible change.
        val methods = AstralCore::class.java.methods.map { it.name }
        assertFalse("AstralCore must not expose a secret getter", methods.any { it == "getSecret" })

        core.deleteSecret("byok", "groq")
        assertEquals(false, (core.hasSecret("byok", "groq") as CoreResult.Success).value)
    }

    @Test
    fun `signing with a missing secret names the scope and key`() = runTest {
        val result = core.useSecret("byok", "cerebras", SignedRequest("POST", "https://api.example/v1"))
        val failure = (result as CoreResult.Failure).cause
        assertEquals(CoreFailure.NoSecret("byok", "cerebras"), failure)
    }

    @Test
    fun `a service it knows nothing about fails as NotUadp and not as Internal`() = runTest {
        val result = core.fetch("nowhere", "read")
        assertTrue((result as CoreResult.Failure).cause is CoreFailure.NotUadp)
    }
}
