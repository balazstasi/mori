package app.mori

import org.json.JSONException
import org.json.JSONObject

/** The saved card and the latest promise made with it, as the promise server describes them. */
data class Wallet(
    val card: Card,
    val promise: Promise?,
    /** Who to write to when something went wrong. */
    val contact: String,
) {
    companion object {
        fun parse(json: String): Wallet = JSONObject(json).run {
            Wallet(
                card = Card.parse(getJSONObject("card")),
                promise = if (isNull("promise")) null else Promise.parse(getJSONObject("promise")),
                contact = getString("contact"),
            )
        }
    }
}

/** The card a broken promise is charged to. Mori only knows its [name], such as "Visa ···· 4242". */
data class Card(
    val status: Status,
    val name: String?,
    /** Where to add the card, while [status] is [Status.PENDING]. */
    val checkoutUrl: String?,
) {
    enum class Status { PENDING, READY, REMOVED }

    companion object {
        fun parse(json: JSONObject) = Card(json.status(), json.text("name"), json.text("checkout_url"))
    }
}

/**
 * A promise to keep Mori on until [endsAt]. The server decides whether it was kept, because it still
 * knows about the promise when Mori is gone.
 */
data class Promise(
    /** Also names this promise in emails. */
    val id: String,
    val status: Status,
    val amountCents: Int,
    /** Whether the money is on hold, instead of charged to the card if the promise is broken. */
    val held: Boolean,
    /** Null until it started. */
    val endsAt: Long?,
    /** When the money is taken unless Mori is on and checks in before. Null while all is well. */
    val deadline: Long?,
    /** Where to confirm the hold, while [status] is [Status.PENDING]. */
    val checkoutUrl: String?,
    /** Where to withdraw from the contract. Null where the law gives no such right, or once it is over. */
    val withdrawUrl: String?,
    /** Where to pay, while [status] is [Status.UNPAID]. */
    val payUrl: String?,
    /** What was taken in the end, or is owed. */
    val chargedCents: Int,
) {
    enum class Status { PENDING, ACTIVE, UNPAID, KEPT, BROKEN, RELEASED, WITHDRAWN, CANCELLED }

    /** Whether the server still waits for something, so Mori has to check in. */
    val open get() = status == Status.PENDING || status == Status.ACTIVE || status == Status.UNPAID

    /** Whether Mori's settings stay as they are. Without a word from the server, that ends at some point too. */
    fun locksSettings(now: Long) = status == Status.ACTIVE && !lost(now)

    /** Whether the server should have settled this long ago, so it is gone and the user may move on. */
    fun lost(now: Long) = status == Status.ACTIVE && endsAt != null && now > endsAt + LOST_AFTER_MS

    companion object {
        val AMOUNTS = listOf(5, 10, 20, 50, 100)
        val DAYS = listOf(1, 3, 5, 7, 14, 21, 28)

        /** Longer promises charge the card, because a hold does not last that long. */
        const val HOLD_DAYS = 5

        private const val LOST_AFTER_MS = 3 * 24 * 60 * 60 * 1000L

        fun parse(json: JSONObject) = Promise(
            id = json.getString("id"),
            status = json.status(),
            amountCents = json.getInt("amount"),
            held = json.getBoolean("held"),
            endsAt = if (json.isNull("ends_at")) null else json.getLong("ends_at"),
            deadline = if (json.isNull("deadline")) null else json.getLong("deadline"),
            checkoutUrl = json.text("checkout_url"),
            withdrawUrl = json.text("withdraw_url"),
            payUrl = json.text("pay_url"),
            chargedCents = json.getInt("charged"),
        )
    }
}

private fun JSONObject.text(name: String) = if (isNull(name)) null else getString(name)

private inline fun <reified T : Enum<T>> JSONObject.status(): T =
    enumValues<T>().firstOrNull { it.name.equals(getString("status"), ignoreCase = true) } ?: throw JSONException("Unknown status")
