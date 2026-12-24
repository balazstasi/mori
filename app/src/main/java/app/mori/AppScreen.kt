package app.mori

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt

/** An app Mori guards, with what its rules allow one at a time. */
enum class GuardedApp(val pkg: String, val title: Int, val optionIcon: Int, val option: Int) {
    INSTAGRAM(Instagram.PACKAGE, R.string.instagram, R.drawable.ic_chat, R.string.instagram_allowed),
    YOUTUBE(YouTube.PACKAGE, R.string.youtube, R.drawable.ic_play, R.string.youtube_allowed),
}

/** One app's settings for the screens to show. Every change is saved right away. */
@Stable
class AppRules(prefs: Prefs, val app: GuardedApp) {
    private val isInstagram = app == GuardedApp.INSTAGRAM

    var on by Saved(if (isInstagram) prefs.instagram else prefs.youtube) {
        if (isInstagram) prefs.instagram = it else prefs.youtube = it
    }

    /** Whether single reels or shorts may open at all. */
    var single by Saved(if (isInstagram) prefs.instagramReels else prefs.youtubeShorts) {
        if (isInstagram) prefs.instagramReels = it else prefs.youtubeShorts = it
    }

    var limit by Saved(prefs.limit(app.pkg)) { prefs.setLimit(app.pkg, it) }

    /** Only Instagram has this one. */
    var home by Saved(prefs.instagramHome) { prefs.instagramHome = it }

    val limited get() = single && limit > 0

    /** What these settings block, in a few words. */
    val blocked
        get() = when {
            !isInstagram -> if (limited) R.string.youtube_blocked_with_limit else R.string.youtube_blocked
            home == InstagramHome.OFF -> if (limited) R.string.instagram_blocked_with_limit else R.string.instagram_blocked
            limited -> R.string.instagram_blocked_home_with_limit
            single -> R.string.instagram_blocked_home
            else -> R.string.instagram_blocked_home_no_reels
        }
}

private class Saved<T>(initial: T, private val save: (T) -> Unit) {
    private val state: MutableState<T> = mutableStateOf(initial)

    operator fun getValue(owner: Any?, property: Any?): T = state.value

    operator fun setValue(owner: Any?, property: Any?, value: T) {
        state.value = value
        save(value)
    }
}

/** Everything the user can set for one app. While a promise runs, [locked] keeps it as it is. */
@Composable
fun AppScreen(rules: AppRules, locked: Boolean, scrolledToday: Int, onBack: () -> Unit) {
    val name = stringResource(rules.app.title)
    Page(name, onBack) {
        val enabled = rules.on && !locked
        // A promise only forbids turning things off.
        MainSwitch(name, stringResource(rules.blocked), rules.on, enabled = !locked || !rules.on, locked) { rules.on = it }
        if (locked) IconText(R.drawable.ic_lock, stringResource(R.string.promise_locked), Modifier.padding(horizontal = 20.dp))
        if (rules.app == GuardedApp.INSTAGRAM) {
            SectionCard { HomeControl(rules.home, enabled) { rules.home = it } }
        }
        SectionCard {
            OptionRow(rules.app, rules.single, enabled, locked) { rules.single = it }
            // A limit only means something while single reels may open at all.
            AnimatedVisibility(visible = rules.single) {
                LimitControl(rules.limit, enabled, { rules.limit = it }, scrolledToday)
            }
        }
    }
}

/** The switch for the whole page, named after the [app] and showing what it [blocks]. */
@Composable
private fun MainSwitch(
    app: String,
    blocks: String,
    checked: Boolean,
    enabled: Boolean,
    locked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Surface(
        shape = MaterialTheme.shapes.extraLarge,
        color = if (checked) colors.primaryContainer else colors.surfaceContainerHighest,
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .toggleable(value = checked, enabled = enabled, role = Role.Switch, onValueChange = onCheckedChange)
                .semantics { contentDescription = "$app, $blocks" }
                .heightIn(min = 80.dp)
                .padding(horizontal = 20.dp, vertical = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                blocks,
                Modifier.weight(1f).alpha(if (checked) 1f else DISABLED_ALPHA),
                style = MaterialTheme.typography.titleLarge,
            )
            Spacer(Modifier.width(16.dp))
            RuleSwitch(checked, onCheckedChange = null, enabled, locked)
        }
    }
}

/** Something the app's rules still allow, with its own switch to turn it off as well. */
@Composable
private fun OptionRow(
    app: GuardedApp,
    checked: Boolean,
    enabled: Boolean,
    locked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
) {
    Row(
        Modifier
            .toggleable(value = checked, enabled = enabled, role = Role.Switch, onValueChange = onCheckedChange)
            .heightIn(min = 48.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(Modifier.weight(1f).alpha(if (enabled) 1f else DISABLED_ALPHA), verticalAlignment = Alignment.CenterVertically) {
            FeatureIcon(app.optionIcon, active = checked)
            Text(stringResource(app.option), style = MaterialTheme.typography.bodyLarge)
        }
        RuleSwitch(checked, onCheckedChange = null, enabled, locked)
    }
}

/** How much of Instagram's Home opens instead of going to Messages. */
@Composable
private fun HomeControl(home: InstagramHome, enabled: Boolean, onHomeChange: (InstagramHome) -> Unit) {
    Row(Modifier.alpha(if (enabled) 1f else DISABLED_ALPHA), verticalAlignment = Alignment.CenterVertically) {
        FeatureIcon(R.drawable.ic_home, active = home != InstagramHome.OFF)
        Text(stringResource(R.string.instagram_home), style = MaterialTheme.typography.bodyLarge)
    }
    Spacer(Modifier.height(12.dp))
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
        HOME_CHOICES.forEachIndexed { i, (choice, label) ->
            SegmentedButton(
                selected = home == choice,
                onClick = { onHomeChange(choice) },
                shape = SegmentedButtonDefaults.itemShape(i, HOME_CHOICES.size),
                enabled = enabled,
            ) {
                Text(stringResource(label))
            }
        }
    }
}

/** How many reels or shorts a day may be scrolled through, from none up to [LIMITS]' last step. */
@Composable
private fun LimitControl(limit: Int, enabled: Boolean, onLimitChange: (Int) -> Unit, scrolledToday: Int) {
    val title = stringResource(R.string.limit_title)
    Column(Modifier.padding(top = 20.dp)) {
        Row(Modifier.alpha(if (enabled) 1f else DISABLED_ALPHA), verticalAlignment = Alignment.CenterVertically) {
            FeatureIcon(R.drawable.ic_hourglass, active = limit > 0)
            Text(title, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
            Text(
                if (limit > 0) stringResource(R.string.limit_per_day, limit) else stringResource(R.string.limit_off),
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.primary,
            )
        }
        Slider(
            value = LIMITS.indexOfFirst { it >= limit }.takeIf { it >= 0 }?.toFloat() ?: LIMITS.lastIndex.toFloat(),
            onValueChange = { onLimitChange(LIMITS[it.roundToInt()]) },
            modifier = Modifier.semantics { contentDescription = title },
            enabled = enabled,
            valueRange = 0f..LIMITS.lastIndex.toFloat(),
            steps = LIMITS.size - 2,
        )
        if (limit > 0) {
            Text(
                stringResource(R.string.limit_today, scrolledToday, limit),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.alpha(if (enabled) 1f else DISABLED_ALPHA),
            )
        }
    }
}

@Composable
private fun FeatureIcon(icon: Int, active: Boolean) {
    SmallIcon(icon, if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant)
    Spacer(Modifier.width(16.dp))
}

/** Material's opacity for disabled content. */
private const val DISABLED_ALPHA = 0.38f

private val HOME_CHOICES = listOf(
    InstagramHome.OFF to R.string.instagram_home_off,
    InstagramHome.STORIES to R.string.instagram_home_stories,
    InstagramHome.FEED to R.string.instagram_home_feed,
)

/** The daily limits the slider steps through. Zero is no scrolling at all. */
private val LIMITS = listOf(0, 10, 20, 30, 50, 75, 100, 150, 200, 300)
