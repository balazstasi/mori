package app.mori

import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.VerticalDivider
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.core.graphics.drawable.toBitmap

/** What is known about a setup step while Mori is off, with its icon and spoken label. */
private enum class Step(val icon: Int, val label: Int) {
    MISSING(R.drawable.ic_step_missing, R.string.step_missing),
    UNKNOWN(R.drawable.ic_step_unknown, R.string.step_unknown),
}

/** Material You: colors from the wallpaper on Android 12 and newer, Material's defaults before. */
@Composable
fun MoriTheme(content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme()
    val colors = when {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.S -> {
            val context = LocalContext.current
            if (dark) dynamicDarkColorScheme(context) else dynamicLightColorScheme(context)
        }
        dark -> darkColorScheme()
        else -> lightColorScheme()
    }
    MaterialTheme(colorScheme = colors, content = content)
}

/** Mori's screens. Home leads to all the others, and Back always returns to it. */
private enum class Destination { HOME, INSTAGRAM, YOUTUBE, PROMISE }

@Composable
fun SettingsScreen(
    prefs: Prefs,
    serviceOn: Boolean,
    onTurnOn: () -> Unit,
    onAppInfo: () -> Unit,
    resumes: Int,
    keeper: PromiseKeeper,
    onOpenPage: (String) -> Unit,
) {
    var screen by rememberSaveable { mutableStateOf(Destination.HOME) }
    val back = { screen = Destination.HOME }
    BackHandler(enabled = screen != Destination.HOME, onBack = back)

    val instagram = remember { AppRules(prefs, GuardedApp.INSTAGRAM) }
    val youtube = remember { AppRules(prefs, GuardedApp.YOUTUBE) }
    val instagramToday = remember(resumes) { prefs.scrolledToday(Instagram.PACKAGE) }
    val youtubeToday = remember(resumes) { prefs.scrolledToday(YouTube.PACKAGE) }
    val promise by keeper.promise
    val now = remember(resumes, promise) { System.currentTimeMillis() }
    val locked = promise?.locksSettings(now) == true

    val saved = rememberSaveableStateHolder()
    // The surface also sets the text color, so text outside the cards follows dark mode.
    Surface(Modifier.fillMaxSize()) {
        AnimatedContent(
            targetState = screen,
            transitionSpec = {
                val forward = if (targetState == Destination.HOME) -1 else 1
                (slideInHorizontally { forward * it / 8 } + fadeIn()) togetherWith
                    (slideOutHorizontally { -forward * it / 8 } + fadeOut())
            },
        ) { shown ->
            saved.SaveableStateProvider(shown) {
                when (shown) {
                    Destination.HOME -> HomeScreen {
                        if (!serviceOn) SetupCard(onTurnOn, onAppInfo)
                        AppRow(instagram, locked, instagramToday, shape = FIRST_ROW) { screen = Destination.INSTAGRAM }
                        AppRow(youtube, locked, youtubeToday, shape = LAST_ROW) { screen = Destination.YOUTUBE }
                        if (promise != null || PromiseKeeper.available) {
                            Spacer(Modifier.height(8.dp))
                            PromiseRow(promise, now) { screen = Destination.PROMISE }
                        }
                    }
                    Destination.INSTAGRAM -> AppScreen(instagram, locked, instagramToday, back)
                    Destination.YOUTUBE -> AppScreen(youtube, locked, youtubeToday, back)
                    Destination.PROMISE ->
                        PromiseScreen(keeper, ready = serviceOn && (instagram.on || youtube.on), now, back, onOpenPage)
                }
            }
        }
    }
}

/** The mark and the tagline above, and what the user can open below, where a thumb reaches it. */
@Composable
private fun HomeScreen(rows: @Composable ColumnScope.() -> Unit) {
    BoxWithConstraints(Modifier.fillMaxSize().safeDrawingPadding(), contentAlignment = Alignment.TopCenter) {
        Column(
            Modifier
                .verticalScroll(rememberScrollState())
                .widthIn(max = MAX_WIDTH)
                .heightIn(min = maxHeight)
                .padding(horizontal = 16.dp, vertical = 24.dp),
            verticalArrangement = Arrangement.SpaceBetween,
        ) {
            Column(Modifier.padding(start = 12.dp, end = 12.dp, top = 40.dp, bottom = 40.dp)) {
                Icon(
                    painterResource(R.drawable.ic_mori_mark),
                    contentDescription = stringResource(R.string.app_name),
                    tint = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.size(width = 72.dp, height = 108.dp),
                )
                Spacer(Modifier.height(32.dp))
                // Narrow enough to break after the comma on wide screens too.
                Text(
                    stringResource(R.string.tagline),
                    Modifier.widthIn(max = 360.dp),
                    style = MaterialTheme.typography.headlineLarge,
                )
            }
            Column(verticalArrangement = Arrangement.spacedBy(ROW_GAP), content = rows)
        }
    }
}

/** Opens the app's settings. The switch on the right turns the whole app on or off right here. */
@Composable
private fun AppRow(rules: AppRules, locked: Boolean, scrolledToday: Int, shape: Shape, onOpen: () -> Unit) {
    val name = stringResource(rules.app.title)
    val icon = rememberAppIcon(rules.app.pkg, 44.dp)
    HomeRow(
        icon = {
            if (icon != null) {
                Image(icon, contentDescription = null, modifier = Modifier.size(44.dp))
            } else {
                // Not installed: a plain circle with the app's first letter.
                Box(
                    Modifier.size(44.dp).clip(CircleShape).background(MaterialTheme.colorScheme.secondaryContainer),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        name.take(1),
                        style = MaterialTheme.typography.titleLarge,
                        color = MaterialTheme.colorScheme.onSecondaryContainer,
                    )
                }
            }
        },
        title = name,
        text = when {
            icon == null -> stringResource(R.string.not_installed)
            !rules.on -> stringResource(R.string.limit_off)
            rules.limited -> stringResource(R.string.limit_today, scrolledToday, rules.limit)
            else -> stringResource(rules.blocked)
        },
        shape = shape,
        color = MaterialTheme.colorScheme.surfaceContainer,
        onOpen = onOpen,
    ) {
        VerticalDivider(Modifier.height(32.dp))
        Spacer(Modifier.width(16.dp))
        // A promise only forbids turning things off.
        RuleSwitch(
            checked = rules.on,
            onCheckedChange = { rules.on = it },
            enabled = !locked || !rules.on,
            locked = locked,
            modifier = Modifier.semantics { contentDescription = name },
        )
    }
}

/** Leads to the promise. It stands out while one runs, and more so when the user has to act. */
@Composable
private fun PromiseRow(promise: Promise?, now: Long, onOpen: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val color = when {
        promise == null -> colors.surfaceContainer
        promise.status == Promise.Status.UNPAID || promise.deadline != null -> colors.errorContainer
        else -> colors.primaryContainer
    }
    HomeRow(
        icon = {
            Box(Modifier.size(44.dp), contentAlignment = Alignment.Center) {
                Icon(painterResource(R.drawable.ic_lock), contentDescription = null)
            }
        },
        title = promise?.title() ?: stringResource(R.string.promise_title),
        text = promise?.takeIf { it.locksSettings(now) }?.goal(now),
        shape = MaterialTheme.shapes.extraLarge,
        color = color,
        onOpen = onOpen,
    ) {
        Icon(painterResource(R.drawable.ic_open), contentDescription = null)
    }
}

@Composable
private fun HomeRow(
    icon: @Composable () -> Unit,
    title: String,
    text: String?,
    shape: Shape,
    color: Color,
    onOpen: () -> Unit,
    end: @Composable () -> Unit,
) {
    Surface(onClick = onOpen, shape = shape, color = color) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 80.dp).padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            icon()
            Spacer(Modifier.width(16.dp))
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.titleMedium)
                if (text != null) {
                    // Faded instead of gray, because the row's color changes.
                    Text(text, Modifier.alpha(0.8f), style = MaterialTheme.typography.bodyMedium)
                }
            }
            Spacer(Modifier.width(16.dp))
            end()
        }
    }
}

/** A screen opened from Home: a bar with its [title], the [content], and [bottom] always in reach. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Page(title: String, onBack: () -> Unit, bottom: @Composable () -> Unit = {}, content: @Composable ColumnScope.() -> Unit) {
    val scroll = TopAppBarDefaults.pinnedScrollBehavior()
    Scaffold(
        modifier = Modifier.nestedScroll(scroll.nestedScrollConnection),
        contentWindowInsets = WindowInsets.safeDrawing,
        topBar = {
            TopAppBar(
                title = { Text(title) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(painterResource(R.drawable.ic_back), stringResource(R.string.back))
                    }
                },
                scrollBehavior = scroll,
            )
        },
        bottomBar = {
            Box(
                Modifier.fillMaxWidth().windowInsetsPadding(
                    WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom),
                ),
                contentAlignment = Alignment.Center,
            ) {
                Box(Modifier.widthIn(max = MAX_WIDTH)) { bottom() }
            }
        },
    ) { insets ->
        Box(Modifier.fillMaxSize().padding(insets), contentAlignment = Alignment.TopCenter) {
            Column(
                Modifier.verticalScroll(rememberScrollState()).widthIn(max = MAX_WIDTH).padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
                content = content,
            )
        }
    }
}

@Composable
private fun SetupCard(onTurnOn: () -> Unit, onAppInfo: () -> Unit) {
    SectionCard {
        SetupRow(Step.MISSING, R.string.setup_accessibility) {
            Button(onClick = onTurnOn) { Text(stringResource(R.string.setup_accessibility_button)) }
        }
        // Android 13 added restricted settings. Apps cannot read whether they are allowed.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            Spacer(Modifier.height(12.dp))
            SetupRow(Step.UNKNOWN, R.string.setup_restricted, R.string.setup_restricted_hint) {
                FilledTonalButton(onClick = onAppInfo) { Text(stringResource(R.string.setup_restricted_button)) }
            }
        }
    }
    Spacer(Modifier.height(8.dp))
}

@Composable
private fun SetupRow(step: Step, title: Int, hint: Int? = null, button: @Composable () -> Unit) {
    val tint = if (step == Step.MISSING) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.outline
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Icon(painterResource(step.icon), stringResource(step.label), tint = tint)
        Spacer(Modifier.width(16.dp))
        Column(Modifier.weight(1f)) {
            Text(stringResource(title), style = MaterialTheme.typography.bodyLarge)
            if (hint != null) {
                Text(
                    stringResource(hint),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        Spacer(Modifier.width(8.dp))
        button()
    }
}

/** A switch that still looks on while a promise has it [locked] on, with a lock in its knob. */
@Composable
fun RuleSwitch(
    checked: Boolean,
    onCheckedChange: ((Boolean) -> Unit)?,
    enabled: Boolean,
    locked: Boolean,
    modifier: Modifier = Modifier,
) {
    val colors = MaterialTheme.colorScheme
    val lockedOn = locked && checked
    Switch(
        checked = checked,
        onCheckedChange = onCheckedChange,
        modifier = modifier,
        thumbContent = if (lockedOn) {
            { Icon(painterResource(R.drawable.ic_lock), contentDescription = null, Modifier.size(SwitchDefaults.IconSize)) }
        } else {
            null
        },
        enabled = enabled,
        colors = if (lockedOn) {
            SwitchDefaults.colors(
                disabledCheckedTrackColor = colors.primary,
                disabledCheckedThumbColor = colors.onPrimary,
                disabledCheckedIconColor = colors.primary,
            )
        } else {
            SwitchDefaults.colors()
        },
    )
}

@Composable
fun SmallIcon(icon: Int, tint: Color) {
    Icon(painterResource(icon), contentDescription = null, tint = tint, modifier = Modifier.size(20.dp))
}

@Composable
fun IconText(icon: Int, text: String, modifier: Modifier = Modifier) {
    val color = MaterialTheme.colorScheme.onSurfaceVariant
    Row(modifier) {
        SmallIcon(icon, color)
        Spacer(Modifier.width(16.dp))
        Text(text, style = MaterialTheme.typography.bodyMedium, color = color)
    }
}

@Composable
fun SectionCard(content: @Composable () -> Unit) {
    Card(
        shape = MaterialTheme.shapes.extraLarge,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
    ) {
        Column(Modifier.fillMaxWidth().padding(20.dp)) { content() }
    }
}

/** The installed app's own launcher icon, so Mori ships no logos. Null when the app is missing. */
@Composable
private fun rememberAppIcon(pkg: String, size: Dp): ImageBitmap? {
    val context = LocalContext.current
    val px = with(LocalDensity.current) { size.roundToPx() }
    return remember(pkg, px) {
        try {
            context.packageManager.getApplicationIcon(pkg).toBitmap(px, px).asImageBitmap()
        } catch (e: PackageManager.NameNotFoundException) {
            null
        }
    }
}

/** Keeps lines short on tablets and in landscape. */
private val MAX_WIDTH = 560.dp

/** The two app rows read as one block: round outside, nearly square where they meet. */
private val ROW_GAP = 4.dp
private val FIRST_ROW = RoundedCornerShape(28.dp, 28.dp, 6.dp, 6.dp)
private val LAST_ROW = RoundedCornerShape(6.dp, 6.dp, 28.dp, 28.dp)
