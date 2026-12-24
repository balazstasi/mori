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
import androidx.compose.runtime.mutableStateOf
import androidx.core.content.edit
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Keeps the current promise and tells the promise server about once an hour whether Mori is on. That is
 * all it sends. When Mori is uninstalled the reports stop, which is how the server finds out.
 */
class PromiseKeeper private constructor(private val context: Context) {

    // The promise lives apart from the settings, because the service starts over whenever those change.
    private val store = context.getSharedPreferences("promise", Context.MODE_PRIVATE)
    private val prefs = Prefs(context)
    private val main = Handler(Looper.getMainLooper())

    // One request at a time, so the server hears "off" and "on" in the order they happened.
    private val worker = Executors.newSingleThreadExecutor()

    private val current = mutableStateOf(store.getString(KEY_PROMISE, null)?.let(Promise::parse))
    val promise: State<Promise?> = current

    /** Whether something the user asked for is on its way to the server. */
    val busy = mutableStateOf(false)

    /** Whether the last thing the user asked for did not get through. */
    val failed = mutableStateOf(false)

    @Volatile private var nextCheckInAt = 0L

    /** Creates a promise and hands its payment page to [onReady]. Nothing is on hold until the user pays there. */
    fun make(dollars: Int, days: Int, onReady: (String) -> Unit) = ask {
        val answer = request("promises", JSONObject().put("amount", dollars * 100).put("days", days))
        store.edit { putString(KEY_TOKEN, answer.getString("token")) }
        answer.remove("token")
        val made = keep(answer)
        schedule()
        made.checkoutUrl?.let { url -> main.post { onReady(url) } }
    }

    /** Breaks the promise on purpose. The money is taken right away. */
    fun giveUp() = ask { keep(request("promise/give-up")) }

    /** Drops a promise whose money is not on hold yet. */
    fun cancel() = ask { keep(request("promise/cancel")) }

    /** Forgets a promise that is over. */
    fun clear() {
        store.edit { clear() }
        current.value = null
        failed.value = false
        context.getSystemService(JobScheduler::class.java).cancelAll()
    }

    /** The service calls this for every event. Jobs alone can be a day late while Mori is rarely opened. */
    fun checkInIfDue() {
        if (SystemClock.elapsedRealtime() >= nextCheckInAt && current.value?.open == true) checkIn()
    }

    /** Reports whether Mori is on and picks up the latest state. [done] hears whether that worked. */
    fun checkIn(done: (Boolean) -> Unit = {}) {
        if (current.value?.open != true) return done(true)
        nextCheckInAt = SystemClock.elapsedRealtime() + CHECK_IN_EVERY_MS
        worker.execute {
            val ok = attempt {
                if (current.value?.open != true) return@attempt
                val on = isGuardServiceOn(context) && (prefs.instagram || prefs.youtube)
                keep(request("promise/check-in", JSONObject().put("on", on)))
            }
            if (!ok) nextCheckInAt = SystemClock.elapsedRealtime() + RETRY_AFTER_MS
            done(ok)
        }
    }

    /** Checks in even if Mori's process ends first, and as soon as there is a network. */
    fun checkInSoon() {
        if (current.value?.open != true) return
        // Android needs a moment to list the service as off after turning it off.
        startJob(JobInfo.Builder(JOB_SOON, job).setMinimumLatency(SOON_MS))
    }

    /** Jobs are gone after a restart of the phone or a forced stop, so the service calls this as it starts. */
    fun schedule() {
        if (current.value?.open == true) startJob(JobInfo.Builder(JOB_HOURLY, job).setPeriodic(CHECK_IN_EVERY_MS))
    }

    private val job get() = ComponentName(context, PromiseJob::class.java)

    private fun startJob(builder: JobInfo.Builder) {
        val jobs = context.getSystemService(JobScheduler::class.java)
        jobs.schedule(builder.setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).build())
    }

    /** Runs something the user asked for, and shows that it is running or failed. */
    private fun ask(block: () -> Unit) {
        busy.value = true
        failed.value = false
        worker.execute {
            failed.value = !attempt(block)
            busy.value = false
        }
    }

    private fun attempt(block: () -> Unit): Boolean = try {
        block()
        true
    } catch (e: IOException) {
        Log.w(TAG, "No answer from the promise server", e)
        false
    } catch (e: JSONException) {
        Log.w(TAG, "Odd answer from the promise server", e)
        false
    }

    private fun keep(answer: JSONObject): Promise {
        val promise = Promise.parse(answer.toString())
        // Nothing was held, so there is nothing to show.
        if (promise.status == Promise.Status.CANCELLED) {
            clear()
        } else {
            store.edit { putString(KEY_PROMISE, answer.toString()) }
            current.value = promise
            if (!promise.open) context.getSystemService(JobScheduler::class.java).cancelAll()
        }
        return promise
    }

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
            if (connection.responseCode !in 200..299) throw IOException("$path: ${connection.responseCode}")
            return JSONObject(connection.inputStream.use { it.readBytes().decodeToString() })
        } finally {
            connection.disconnect()
        }
    }

    companion object {
        private const val TAG = "PromiseKeeper"
        private const val KEY_TOKEN = "token"
        private const val KEY_PROMISE = "promise"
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
