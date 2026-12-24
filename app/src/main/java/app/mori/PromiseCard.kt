package app.mori

import android.net.Uri
import android.text.format.DateUtils
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp

/** Offers to put money on hold. [ready] is whether Mori guards anything right now. */
@Composable
fun MakePromiseCard(keeper: PromiseKeeper, ready: Boolean, onOpenPage: (String) -> Unit) {
    var dollars by rememberSaveable { mutableIntStateOf(20) }
    var days by rememberSaveable { mutableIntStateOf(3) }
    SectionCard {
        PromiseTitle(stringResource(R.string.promise_title))
        Text(stringResource(R.string.promise_intro), style = MaterialTheme.typography.bodyLarge)
        Spacer(Modifier.height(16.dp))
        Choice(stringResource(R.string.promise_amount), Promise.AMOUNTS, dollars, { "$$it" }) { dollars = it }
        Spacer(Modifier.height(12.dp))
        Choice(stringResource(R.string.promise_days), Promise.DAYS, days, { "$it" }) { days = it }
        Spacer(Modifier.height(16.dp))
        Details(stringResource(R.string.promise_rules, "$$dollars"))
        TextButton(onClick = { onOpenPage(PromiseKeeper.TERMS_URL) }, contentPadding = PaddingValues(0.dp)) {
            Text(stringResource(R.string.promise_terms))
        }
        Spacer(Modifier.height(8.dp))
        Button(
            onClick = { keeper.make(dollars, days, onOpenPage) },
            enabled = ready && !keeper.busy.value,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Text(pluralStringResource(R.plurals.promise_make, days, "$$dollars", days))
        }
        if (!ready) Details(stringResource(R.string.promise_not_ready))
        FailedNote(keeper)
    }
}

/** The promise the user made: how to pay, how long is left, or how it ended. */
@Composable
fun PromiseCard(promise: Promise, keeper: PromiseKeeper, now: Long, onOpenPage: (String) -> Unit) {
    val amount = dollars(promise.amountCents)
    SectionCard {
        when (promise.status) {
            Promise.Status.PENDING -> {
                PromiseTitle(stringResource(R.string.promise_pending_title))
                Details(stringResource(R.string.promise_pending, amount))
                Actions {
                    TextButton(onClick = keeper::cancel, enabled = !keeper.busy.value) {
                        Text(stringResource(R.string.promise_cancel))
                    }
                    Button(onClick = { promise.checkoutUrl?.let(onOpenPage) }, enabled = !keeper.busy.value) {
                        Text(stringResource(R.string.promise_pay))
                    }
                }
            }
            Promise.Status.ACTIVE -> ActivePromise(promise, keeper, amount, now, onOpenPage)
            Promise.Status.KEPT -> Result(keeper, R.string.promise_kept_title, stringResource(R.string.promise_kept, amount))
            Promise.Status.BROKEN -> {
                val mail = mailTo(promise, R.string.promise_refund_subject, R.string.promise_refund_body)
                Result(keeper, R.string.promise_broken_title, stringResource(R.string.promise_broken, amount)) {
                    TextButton(onClick = { onOpenPage(mail) }) { Text(stringResource(R.string.promise_refund)) }
                }
            }
            Promise.Status.WITHDRAWN -> Result(
                keeper,
                R.string.promise_withdrawn_title,
                if (promise.chargedCents > 0) {
                    stringResource(R.string.promise_withdrawn, dollars(promise.chargedCents))
                } else {
                    stringResource(R.string.promise_released, amount)
                },
            )
            // Without an end it never started, because the card does not hold money for long enough.
            Promise.Status.RELEASED, Promise.Status.CANCELLED -> Result(
                keeper,
                R.string.promise_released_title,
                stringResource(if (promise.endsAt == null) R.string.promise_card_too_short else R.string.promise_released, amount),
            )
        }
        FailedNote(keeper)
    }
}

@Composable
private fun ActivePromise(promise: Promise, keeper: PromiseKeeper, amount: String, now: Long, onOpenPage: (String) -> Unit) {
    var givingUp by rememberSaveable { mutableStateOf(false) }
    PromiseTitle(stringResource(R.string.promise_active_title, amount))
    if (promise.lost(now)) {
        Details(stringResource(R.string.promise_lost))
        Actions { TextButton(onClick = keeper::clear) { Text(stringResource(R.string.promise_done)) } }
        return
    }
    if (promise.deadline != null) {
        Text(
            stringResource(R.string.promise_deadline, time(promise.deadline), amount),
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.error,
        )
    } else {
        Text(stringResource(R.string.promise_until, time(promise.endsAt ?: now)), style = MaterialTheme.typography.bodyLarge)
    }
    Spacer(Modifier.height(4.dp))
    Details(stringResource(R.string.promise_locked))
    Actions {
        TextButton(
            onClick = { givingUp = true },
            enabled = !keeper.busy.value,
            colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error),
        ) {
            Text(stringResource(R.string.promise_give_up))
        }
    }
    val mail = mailTo(promise, R.string.promise_help_subject, R.string.promise_help_body)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(20.dp)) {
        QuietLink(R.string.promise_terms) { onOpenPage(PromiseKeeper.TERMS_URL) }
        QuietLink(R.string.promise_help) { onOpenPage(mail) }
        // EU law asks for this link, with this wording, for as long as the right lasts.
        promise.withdrawUrl?.let { url -> QuietLink(R.string.promise_withdraw) { onOpenPage(url) } }
    }
    if (givingUp) {
        AlertDialog(
            onDismissRequest = { givingUp = false },
            title = { Text(stringResource(R.string.promise_give_up_title)) },
            text = { Text(stringResource(R.string.promise_give_up_text, amount)) },
            confirmButton = {
                TextButton(
                    onClick = {
                        givingUp = false
                        keeper.giveUp()
                    },
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error),
                ) {
                    Text(stringResource(R.string.promise_give_up_confirm, amount))
                }
            },
            dismissButton = {
                TextButton(onClick = { givingUp = false }) { Text(stringResource(R.string.promise_keep_going)) }
            },
        )
    }
}

@Composable
private fun Result(keeper: PromiseKeeper, title: Int, text: String, action: @Composable () -> Unit = {}) {
    PromiseTitle(stringResource(title))
    Details(text)
    Actions {
        action()
        TextButton(onClick = keeper::clear) { Text(stringResource(R.string.promise_done)) }
    }
}

/** An email to the people behind Mori that already says which promise it is about. */
@Composable
private fun mailTo(promise: Promise, subject: Int, body: Int) =
    "mailto:${promise.contact}?subject=${Uri.encode(stringResource(subject))}&body=${Uri.encode(stringResource(body, promise.id))}"

@Composable
private fun QuietLink(text: Int, onClick: () -> Unit) {
    TextButton(
        onClick = onClick,
        contentPadding = PaddingValues(0.dp),
        colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurfaceVariant),
    ) {
        Text(stringResource(text), style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
private fun PromiseTitle(text: String) {
    Text(text, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary)
    Spacer(Modifier.height(8.dp))
}

@Composable
private fun Details(text: String) {
    Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun Actions(content: @Composable () -> Unit) {
    Spacer(Modifier.height(8.dp))
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
        verticalAlignment = Alignment.CenterVertically,
    ) { content() }
}

@Composable
private fun FailedNote(keeper: PromiseKeeper) {
    if (!keeper.failed.value) return
    Spacer(Modifier.height(8.dp))
    Text(
        stringResource(R.string.promise_failed),
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.error,
    )
}

@Composable
private fun Choice(title: String, choices: List<Int>, selected: Int, label: (Int) -> String, onSelect: (Int) -> Unit) {
    Text(title, style = MaterialTheme.typography.labelLarge)
    Spacer(Modifier.height(4.dp))
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
        choices.forEachIndexed { i, choice ->
            SegmentedButton(
                selected = choice == selected,
                onClick = { onSelect(choice) },
                shape = SegmentedButtonDefaults.itemShape(i, choices.size),
                // The check mark leaves no room for "$100" with five choices in a row.
                icon = {},
            ) {
                Text(label(choice))
            }
        }
    }
}

private fun dollars(cents: Int) = if (cents % 100 == 0) "$${cents / 100}" else "$%.2f".format(cents / 100.0)

@Composable
private fun time(at: Long): String = DateUtils.formatDateTime(
    LocalContext.current,
    at,
    DateUtils.FORMAT_SHOW_WEEKDAY or DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_SHOW_TIME or DateUtils.FORMAT_ABBREV_ALL,
)
