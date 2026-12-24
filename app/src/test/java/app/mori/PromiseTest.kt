package app.mori

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PromiseTest {

    private val day = 24 * 60 * 60 * 1000L

    private fun wallet(card: String, promise: String = "null") =
        Wallet.parse("""{"card":$card,"promise":$promise,"contact":"help@example.com"}""")

    private val visa = """{"status":"ready","name":"Visa ···· 4242","checkout_url":null}"""

    private fun promise(status: String, endsAt: String = "null", deadline: String = "null", url: String = "null") = wallet(
        visa,
        """{"id":"p1","status":"$status","amount":2000,"days":3,"held":true,"ends_at":$endsAt,"reason":null,"deadline":$deadline,
            "charged":0,"checkout_url":$url,"withdraw_url":null,"pay_url":null}""",
    ).promise!!

    @Test
    fun readsWhatTheServerSends() {
        val adding = wallet("""{"status":"pending","name":null,"checkout_url":"https://pay.example"}""")
        assertEquals(Wallet(Card(Card.Status.PENDING, null, "https://pay.example"), null, "help@example.com"), adding)
        assertEquals(Card(Card.Status.READY, "Visa ···· 4242", null), wallet(visa).card)
        val pending = promise("pending", url = "\"https://pay.example\"")
        assertEquals(Promise("p1", Promise.Status.PENDING, 2000, true, null, null, "https://pay.example", null, null, 0), pending)
        val warned = promise("active", endsAt = "1800000000000", deadline = "1799999999999")
        assertEquals(1_800_000_000_000, warned.endsAt)
        assertEquals(1_799_999_999_999, warned.deadline)
        assertNull(warned.checkoutUrl)
    }

    @Test
    fun onlyARunningPromiseLocksSettings() {
        assertTrue(promise("active", endsAt = "${3 * day}").locksSettings(now = day))
        for (status in listOf("pending", "unpaid", "kept", "broken", "released", "withdrawn", "cancelled")) {
            assertFalse(status, promise(status, endsAt = "${3 * day}").locksSettings(now = day))
        }
    }

    @Test
    fun anUnpaidPromiseIsStillLookedAfter() {
        for (status in listOf("pending", "active", "unpaid")) assertTrue(status, promise(status).open)
        for (status in listOf("kept", "broken", "released", "withdrawn", "cancelled")) assertFalse(status, promise(status).open)
    }

    @Test
    fun settingsUnlockWhenTheServerIsGone() {
        val promise = promise("active", endsAt = "${3 * day}")
        assertTrue(promise.locksSettings(now = 5 * day))
        assertFalse(promise.locksSettings(now = 6 * day + 1))
        assertTrue(promise.lost(now = 6 * day + 1))
    }
}
