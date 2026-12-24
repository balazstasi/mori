package app.mori

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.core.content.edit
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Keeps the saved card and the current promise, and tells the promise server about once an hour
 * whether Mori is on. That is all it sends. When Mori is uninstalled the reports stop, which is how
 * the server finds out.
 */
class PromiseKeeper private constructor(private val context: Context) {

    // This lives apart from the settings, because the service starts over whenever those change.
    private val store = context.getSharedPreferences("wallet", Context.MODE_PRIVATE)
    private val prefs = Prefs(context)
    private val main = Handler(Looper.getMainLooper())

    // One request at a time, so the server hears "off" and "on" in the order they happened.
    private val worker = Executors.newSingleThreadExecutor()

    private val current = mutableStateOf(store.getString(KEY_WALLET, null)?.let(Wallet::parse))
    private val dismissed = mutableStateOf(store.getString(KEY_DISMISSED, null))

    /** The saved card, or null before one was added. */
    val wallet: State<Wallet?> = current

    /** The promise to show. One that never started, or that the user is done with, is none. */
    val promise: State<Promise?> = derivedStateOf {
        current.value?.promise?.takeIf { it.status != Promise.Status.CANCELLED && it.id != dismissed.value }
    }

    /** Whether something the user asked for is on its way to the server. */
    val busy = mutableStateOf(false)

    /** Why the last thing the user asked for did not work, as a string resource. */
    val failure = mutableStateOf<Int?>(null)

    @Volatile private var nextCheckInAt = 0L

    /** Whether the server waits for something, or may have started a promise without Mori hearing of it. */
    private val waiting
        get() = current.value?.card?.status == Card.Status.PENDING || promise.value?.open == true || store.getBoolean(KEY_UNSURE, false)

    /** Hands Stripe's page to add a card to [onPage]. Adding it costs nothing. */
    fun addCard(onPage: (String) -> Unit) = ask {
        val answer = request("cards")
        store.edit { putString(KEY_TOKEN, answer.getString("token")) }
        answer.remove("token")
        keep(answer)?.card?.checkoutUrl?.let { url -> main.post { onPage(url) } }
    }

    fun removeCard() = ask { keep(request("card/remove")) }

    /** Makes a promise with the saved card. If the bank wants to confirm it, [onPage] gets the page for that. */
    fun make(dollars: Int, days: Int, onPage: (String) -> Unit) = ask {
        // The promise can start even if its answer gets lost, and then Mori has to check in for it.
        store.edit(commit = true) { putBoolean(KEY_UNSURE, true) }
        schedule()
        try {
            keep(request("promises", JSONObject().put("amount", dollars * 100).put("days", days)))
        } catch (e: IOException) {
            if (e is Refused) throw e
            sync()
            if (promise.value?.open != true) throw e
        }
        promise.value?.checkoutUrl?.let { url -> main.post { onPage(url) } }
    }

    /** Breaks the promise on purpose. The money is taken right away. */
    fun giveUp() = ask { keep(request("promise/give-up")) }

    /** Drops a promise whose hold is not confirmed yet. */
    fun cancel() = ask { keep(request("promise/cancel")) }

    /** Stops showing a promise that is over. */
    fun dismiss() {
        val id = promise.value?.id
        store.edit { putString(KEY_DISMISSED, id) }
        dismissed.value = id
        failure.value = null
        if (!waiting) jobs.cancelAll()
    }

    /** The service calls this for every event. Jobs alone can be a day late while Mori is rarely opened. */
    fun checkInIfDue() {
        if (SystemClock.elapsedRealtime() >= nextCheckInAt && waiting) checkIn()
    }

    /** Reports whether Mori is on and picks up the latest state. [done] hears whether that worked. */
    fun checkIn(done: (Boolean) -> Unit = {}) {
        if (!waiting) return done(true)
        nextCheckInAt = SystemClock.elapsedRealtime() + CHECK_IN_EVERY_MS
        worker.execute {
            val ok = attempt { if (waiting) sync() } == null
            if (!ok) nextCheckInAt = SystemClock.elapsedRealtime() + RETRY_AFTER_MS
            done(ok)
        }
    }

    private fun sync() {
        val on = isGuardServiceOn(context) && (prefs.instagram || prefs.youtube)
        keep(request("sync", JSONObject().put("on", on)))
    }

    /** Checks in even if Mori's process ends first, and as soon as there is a network. */
    fun checkInSoon() {
        if (!waiting) return
        // Android needs a moment to list the service as off after turning it off.
        startJob(JobInfo.Builder(JOB_SOON, job).setMinimumLatency(SOON_MS))
    }

    /** Jobs are gone after a restart of the phone or a forced stop, so the service calls this as it starts. */
    fun schedule() {
        // Scheduling it again runs it right away, and as it ends up here too, that would never stop.
        if (!waiting || jobs.getPendingJob(JOB_HOURLY) != null) return
        startJob(JobInfo.Builder(JOB_HOURLY, job).setPeriodic(CHECK_IN_EVERY_MS))
    }

    private val job get() = ComponentName(context, PromiseJob::class.java)
    private val jobs get() = context.getSystemService(JobScheduler::class.java)

    private fun startJob(builder: JobInfo.Builder) {
        jobs.schedule(builder.setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).build())
    }

    /** Runs something the user asked for, and shows that it is running or failed. */
    private fun ask(block: () -> Unit) {
        busy.value = true
        failure.value = null
        worker.execute {
            failure.value = attempt(block)
            busy.value = false
        }
    }

    /** Null if that worked, otherwise what to tell the user. */
    private fun attempt(block: () -> Unit): Int? = try {
        block()
        null
    } catch (e: Refused) {
        Log.w(TAG, "The promise server refused", e)
        R.string.promise_refused
    } catch (e: IOException) {
        Log.w(TAG, "No answer from the promise server", e)
        R.string.promise_failed
    } catch (e: JSONException) {
        Log.w(TAG, "Odd answer from the promise server", e)
        R.string.promise_failed
    }

    /** Stores what the server said. Null when there is no card any more, so nothing to keep. */
    private fun keep(answer: JSONObject): Wallet? {
        val wallet = Wallet.parse(answer.toString()).takeIf { it.card.status != Card.Status.REMOVED }
        store.edit {
            if (wallet == null) clear() else putString(KEY_WALLET, answer.toString()).remove(KEY_UNSURE)
        }
        current.value = wallet
        if (waiting) schedule() else jobs.cancelAll()
        return wallet
    }

    /** The server understood, but this card has an open or unpaid promise. */
    private class Refused(path: String) : IOException(path)

    private fun request(path: String, body: JSONObject = JSONObject()): JSONObject {
        val connection = URL("${BuildConfig.PROMISE_URL}/$path").openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = TIMEOUT_MS
            connection.readTimeout = TIMEOUT_MS
            connection.requestMethod = "POST"
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json")
            store.getString(KEY_TOKEN, null)?.let { connection.setRequestProperty("Authorization", "Bearer $it") }
            connection.outputStream.use { it.write(body.toString().toByteArray()) }
            if (connection.responseCode == HttpURLConnection.HTTP_CONFLICT) throw Refused(path)
            if (connection.responseCode !in 200..299) throw IOException("$path: ${connection.responseCode}")
            return JSONObject(connection.inputStream.use { it.readBytes().decodeToString() })
        } finally {
            connection.disconnect()
        }
    }

    companion object {
        private const val TAG = "PromiseKeeper"
        private const val KEY_TOKEN = "token"
        private const val KEY_WALLET = "wallet"
        private const val KEY_DISMISSED = "dismissed"
        private const val KEY_UNSURE = "unsure"
        private const val JOB_HOURLY = 1
        private const val JOB_SOON = 2
        private const val SOON_MS = 2_000L
        private const val CHECK_IN_EVERY_MS = 60 * 60 * 1000L
        private const val RETRY_AFTER_MS = 5 * 60 * 1000L
        private const val TIMEOUT_MS = 20_000

        /** Builds without a promise server leave the feature out. */
        val available = BuildConfig.PROMISE_URL.isNotEmpty()

        const val TERMS_URL = "${BuildConfig.PROMISE_URL}/terms"

        @Volatile private var instance: PromiseKeeper? = null

        fun get(context: Context): PromiseKeeper = instance ?: synchronized(this) {
            instance ?: PromiseKeeper(context.applicationContext).also { instance = it }
        }
    }
}

/** Checks in while neither Mori's screen nor its service runs. */
class PromiseJob : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        PromiseKeeper.get(this).checkIn { ok -> jobFinished(params, !ok) }
        return true
    }

    override fun onStopJob(params: JobParameters) = true
}
