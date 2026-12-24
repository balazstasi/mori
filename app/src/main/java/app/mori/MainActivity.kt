package app.mori

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.core.net.toUri

class MainActivity : ComponentActivity() {

    // Read again on every resume, because the user turns it on in Settings and comes back.
    private val serviceOn = mutableStateOf(false)

    // Counts rise while the user scrolls in other apps, so the screen reads them again on each resume.
    private val resumes = mutableIntStateOf(0)

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val prefs = Prefs(this)
        setContent {
            MoriTheme {
                SettingsScreen(
                    prefs = prefs,
                    serviceOn = serviceOn.value,
                    onTurnOn = ::openAccessibilitySettings,
                    onAppInfo = ::openAppInfo,
                    resumes = resumes.intValue,
                    keeper = PromiseKeeper.get(this),
                    onOpenPage = ::openPage,
                )
            }
        }
    }

    override fun onResume() {
        super.onResume()
        serviceOn.value = isGuardServiceOn(this)
        resumes.intValue++
        // Shows a payment that was just made, and answers a warning by email.
        PromiseKeeper.get(this).checkIn()
    }

    private fun openAppInfo() {
        startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
    }

    // Mori's own details page needs a permission only system apps hold, so this opens the full list.
    private fun openAccessibilitySettings() {
        startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
    }

    private fun openPage(url: String) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, url.toUri()))
        } catch (e: ActivityNotFoundException) {
            val text = if (url.startsWith("mailto:")) {
                getString(R.string.promise_no_mail_app, url.removePrefix("mailto:").substringBefore('?'))
            } else {
                getString(R.string.promise_no_browser)
            }
            Toast.makeText(this, text, Toast.LENGTH_LONG).show()
        }
    }
}
