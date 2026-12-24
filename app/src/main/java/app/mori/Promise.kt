package app.mori

import org.json.JSONException
import org.json.JSONObject

/**
 * Money on hold until [endsAt], as the promise server describes it. The server decides whether it was
 * kept, because it still knows about the promise when Mori is gone.
 */
data class Promise(
    val status: Status,
    val amountCents: Int,
    /** Null until the hold is in place. */
    val endsAt: Long?,
    /** When the money is taken unless Mori is on and checks in before. Null while all is well. */
    val deadline: Long?,
    /** Where to put the money on hold, while [status] is [Status.PENDING]. */
    val checkoutUrl: String?,
    /** Where to withdraw from the contract. Null where the law gives no such right, or once it is over. */
    val withdrawUrl: String?,
    /** What was taken in the end. */
    val chargedCents: Int,
    /** Names this promise in emails to [contact]. */
    val id: String,
    val contact: String,
) {
    enum class Status { PENDING, ACTIVE, KEPT, BROKEN, RELEASED, WITHDRAWN, CANCELLED }

    /** Whether the server still waits for something, so Mori has to check in. */
    val open get() = status == Status.PENDING || status == Status.ACTIVE

    /** Whether Mori's settings stay as they are. Without a word from the server, that ends at some point too. */
    fun locksSettings(now: Long) = status == Status.ACTIVE && !lost(now)

    /** Whether the server should have settled this long ago, so it is gone and the user may move on. */
    fun lost(now: Long) = status == Status.ACTIVE && endsAt != null && now > endsAt + LOST_AFTER_MS

    companion object {
        val AMOUNTS = listOf(5, 10, 20, 50, 100)
        val DAYS = listOf(1, 2, 3, 4, 5)

        // The bank lets go of the money within a week of the hold, whatever the server does.
        private const val LOST_AFTER_MS = 3 * 24 * 60 * 60 * 1000L

        fun parse(json: String): Promise = JSONObject(json).run {
            Promise(
                status = Status.entries.firstOrNull { it.name.equals(getString("status"), ignoreCase = true) }
                    ?: throw JSONException("Unknown status"),
                amountCents = getInt("amount"),
                endsAt = if (isNull("ends_at")) null else getLong("ends_at"),
                deadline = if (isNull("deadline")) null else getLong("deadline"),
                checkoutUrl = if (isNull("checkout_url")) null else getString("checkout_url"),
                withdrawUrl = if (isNull("withdraw_url")) null else getString("withdraw_url"),
                chargedCents = getInt("charged"),
                id = getString("id"),
                contact = getString("contact"),
            )
        }
    }
}
