package app.mori

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PromiseTest {

    private val day = 24 * 60 * 60 * 1000L

    private fun parse(status: String, endsAt: String = "null", deadline: String = "null", url: String = "null", withdraw: String = "null") =
        Promise.parse("""{"status":"$status","amount":2000,"days":3,"ends_at":$endsAt,"reason":null,"deadline":$deadline,"checkout_url":$url,"withdraw_url":$withdraw,"charged":0,"id":"p1","contact":"help@example.com"}""")

    @Test
    fun readsWhatTheServerSends() {
        val pending = parse("pending", url = "\"https://pay.example\"")
        assertEquals(Promise(Promise.Status.PENDING, 2000, null, null, "https://pay.example", null, 0, "p1", "help@example.com"), pending)
        val warned = parse("active", endsAt = "1800000000000", deadline = "1799999999999")
        assertEquals(1_800_000_000_000, warned.endsAt)
        assertEquals(1_799_999_999_999, warned.deadline)
        assertNull(warned.checkoutUrl)
        assertEquals("https://p.example", parse("active", withdraw = "\"https://p.example\"").withdrawUrl)
    }

    @Test
    fun onlyARunningPromiseLocksSettings() {
        assertTrue(parse("active", endsAt = "${3 * day}").locksSettings(now = day))
        for (status in listOf("pending", "kept", "broken", "released", "withdrawn", "cancelled")) {
            assertFalse(status, parse(status, endsAt = "${3 * day}").locksSettings(now = day))
        }
    }

    @Test
    fun settingsUnlockWhenTheServerIsGone() {
        val promise = parse("active", endsAt = "${3 * day}")
        assertTrue(promise.locksSettings(now = 5 * day))
        assertFalse(promise.locksSettings(now = 6 * day + 1))
        assertTrue(promise.lost(now = 6 * day + 1))
    }
}
