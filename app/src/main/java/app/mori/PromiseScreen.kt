package app.mori

import android.net.Uri
import android.text.format.DateUtils
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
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
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp

/** Everything about the promise: adding a card, making one, and what became of it. */
@Composable
fun PromiseScreen(keeper: PromiseKeeper, ready: Boolean, now: Long, onBack: () -> Unit, onOpenPage: (String) -> Unit) {
    val promise by keeper.promise
    val card = keeper.wallet.value?.card
    val shown = promise
    when {
        shown != null -> ThePromise(shown, keeper, now, onBack, onOpenPage)
        card?.status == Card.Status.READY -> MakePromise(keeper, card, ready, onBack, onOpenPage)
        else -> AddCard(keeper, card, onBack, onOpenPage)
    }
}

@Composable
private fun PromisePage(
    keeper: PromiseKeeper,
    onBack: () -> Unit,
    bottom: @Composable () -> Unit = {},
    content: @Composable ColumnScope.() -> Unit,
) {
    Page(
        stringResource(R.string.promise_title),
        onBack,
        bottom = {
            Column(Modifier.fillMaxWidth().padding(16.dp), Arrangement.spacedBy(8.dp)) {
                keeper.failure.value?.let {
                    Text(stringResource(it), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
                }
                bottom()
            }
        },
        content = content,
    )
}

/** Mori asks for a [card] first. A pending one was started, but not finished on Stripe's page. */
@Composable
private fun AddCard(keeper: PromiseKeeper, card: Card?, onBack: () -> Unit, onOpenPage: (String) -> Unit) {
    val pending = card?.status == Card.Status.PENDING
    val free = !keeper.busy.value
    PromisePage(
        keeper,
        onBack,
        bottom = {
            if (pending) {
                MainButton(stringResource(R.string.promise_continue), free) { card.checkoutUrl?.let(onOpenPage) }
                SideButton(stringResource(R.string.promise_cancel), free, onClick = keeper::removeCard)
            } else {
                MainButton(stringResource(R.string.promise_card_add), free) { keeper.addCard(onOpenPage) }
            }
        },
    ) {
        if (pending) {
            Headline(stringResource(R.string.promise_card_pending_title))
            Details(stringResource(R.string.promise_card_pending))
        } else {
            Headline(stringResource(R.string.promise_intro))
            Details(stringResource(R.string.promise_card_intro))
            Links { QuietLink(R.string.promise_terms) { onOpenPage(PromiseKeeper.TERMS_URL) } }
        }
    }
}

/** Offers a promise. [ready] is whether Mori guards anything right now. */
@Composable
private fun MakePromise(keeper: PromiseKeeper, card: Card, ready: Boolean, onBack: () -> Unit, onOpenPage: (String) -> Unit) {
    var dollars by rememberSaveable { mutableIntStateOf(20) }
    var days by rememberSaveable { mutableIntStateOf(3) }
    var confirming by rememberSaveable { mutableStateOf(false) }
    val amount = "$$dollars"
    val cardName = card.name.orEmpty()
    val label = pluralStringResource(R.plurals.promise_make, days, amount, days)
    val free = !keeper.busy.value
    PromisePage(
        keeper,
        onBack,
        bottom = {
            if (!ready) Details(stringResource(R.string.promise_not_ready))
            MainButton(label, enabled = ready && free) { confirming = true }
        },
    ) {
        SectionCard {
            Choice(stringResource(R.string.promise_amount), Promise.AMOUNTS, dollars, { "$$it" }) { dollars = it }
            Spacer(Modifier.height(20.dp))
            Choice(stringResource(R.string.promise_days), Promise.DAYS, days, { "$it" }) { days = it }
        }
        SectionCard {
            Text(
                stringResource(
                    if (days <= Promise.HOLD_DAYS) R.string.promise_with_hold else R.string.promise_with_card,
                    amount,
                    cardName,
                ),
                style = MaterialTheme.typography.bodyLarge,
            )
            Spacer(Modifier.height(12.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                SmallIcon(R.drawable.ic_card, MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.width(12.dp))
                Text(cardName, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                TextButton(onClick = keeper::removeCard, enabled = free) { Text(stringResource(R.string.promise_card_remove)) }
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Details(stringResource(R.string.promise_rules, amount))
            stringArrayResource(R.array.promise_rules_list).forEach {
                Row {
                    Details("•")
                    Spacer(Modifier.width(8.dp))
                    Details(it)
                }
            }
        }
        IconText(R.drawable.ic_lock, stringResource(R.string.promise_locked))
        Links { QuietLink(R.string.promise_terms) { onOpenPage(PromiseKeeper.TERMS_URL) } }
    }
    if (confirming) {
        Confirm(
            title = label,
            text = stringResource(R.string.promise_confirm_text, amount, cardName),
            // EU law wants the button that makes the contract to say that it can cost money.
            confirm = stringResource(R.string.promise_confirm),
            dismiss = stringResource(R.string.promise_not_now),
            onDismiss = { confirming = false },
        ) {
            keeper.make(dollars, days, onOpenPage)
        }
    }
}

/** The promise the user made: how long is left, what is missing, or how it ended. */
@Composable
private fun ThePromise(promise: Promise, keeper: PromiseKeeper, now: Long, onBack: () -> Unit, onOpenPage: (String) -> Unit) {
    val amount = dollars(promise.amountCents)
    val charged = dollars(promise.chargedCents)
    val contact = keeper.wallet.value?.contact.orEmpty()
    val help = mailTo(contact, promise, R.string.promise_help_subject, R.string.promise_help_body)
    val refund = mailTo(contact, promise, R.string.promise_refund_subject, R.string.promise_refund_body)
    val free = !keeper.busy.value
    val lost = promise.lost(now)
    var givingUp by rememberSaveable { mutableStateOf(false) }
    PromisePage(
        keeper,
        onBack,
        bottom = {
            when {
                promise.status == Promise.Status.PENDING -> {
                    promise.checkoutUrl?.let { url ->
                        MainButton(stringResource(R.string.promise_continue), free) { onOpenPage(url) }
                    }
                    SideButton(stringResource(R.string.promise_cancel), free, onClick = keeper::cancel)
                }
                promise.status == Promise.Status.UNPAID -> {
                    MainButton(stringResource(R.string.promise_pay, charged)) { promise.payUrl?.let(onOpenPage) }
                    SideButton(stringResource(R.string.promise_help)) { onOpenPage(help) }
                }
                promise.status == Promise.Status.ACTIVE && !lost ->
                    SideButton(stringResource(R.string.promise_give_up), free, danger = true) { givingUp = true }
                else -> {
                    MainButton(stringResource(R.string.promise_done)) {
                        onBack()
                        keeper.dismiss()
                    }
                    if (promise.status == Promise.Status.BROKEN) {
                        SideButton(stringResource(R.string.promise_refund)) { onOpenPage(refund) }
                    }
                }
            }
        },
    ) {
        when (promise.status) {
            Promise.Status.ACTIVE -> if (lost) {
                Headline(promise.title())
                Details(stringResource(R.string.promise_lost))
            } else {
                Details(promise.title())
                Headline(promise.goal(now), danger = promise.deadline != null)
                IconText(R.drawable.ic_lock, stringResource(R.string.promise_locked))
                Links {
                    QuietLink(R.string.promise_terms) { onOpenPage(PromiseKeeper.TERMS_URL) }
                    QuietLink(R.string.promise_help) { onOpenPage(help) }
                    // EU law asks for this link, with this wording, for as long as the right lasts.
                    promise.withdrawUrl?.let { url -> QuietLink(R.string.promise_withdraw) { onOpenPage(url) } }
                }
            }
            else -> {
                Headline(promise.title())
                Details(
                    when (promise.status) {
                        Promise.Status.PENDING -> stringResource(R.string.promise_pending, amount)
                        Promise.Status.UNPAID -> stringResource(R.string.promise_unpaid, charged)
                        Promise.Status.KEPT -> stringResource(if (promise.held) R.string.promise_kept else R.string.promise_kept_card, amount)
                        Promise.Status.BROKEN -> stringResource(R.string.promise_broken, amount)
                        Promise.Status.WITHDRAWN -> when {
                            promise.chargedCents == 0 -> stringResource(R.string.promise_free)
                            promise.held -> stringResource(R.string.promise_withdrawn, charged)
                            else -> stringResource(R.string.promise_withdrawn_card, charged)
                        }
                        else -> stringResource(if (promise.endsAt == null) R.string.promise_card_too_short else R.string.promise_free, amount)
                    },
                )
            }
        }
    }
    if (givingUp) {
        Confirm(
            title = stringResource(R.string.promise_give_up_title),
            text = stringResource(R.string.promise_give_up_text, amount),
            confirm = stringResource(R.string.promise_give_up_confirm, amount),
            dismiss = stringResource(R.string.promise_keep_going),
            danger = true,
            onDismiss = { givingUp = false },
            onConfirm = keeper::giveUp,
        )
    }
}

/** Where the promise stands, in a few words. */
@Composable
fun Promise.title(): String = when (status) {
    Promise.Status.PENDING -> stringResource(R.string.promise_pending_title)
    Promise.Status.ACTIVE ->
        stringResource(if (held) R.string.promise_active_title else R.string.promise_active_card_title, dollars(amountCents))
    Promise.Status.UNPAID -> stringResource(R.string.promise_unpaid_title)
    Promise.Status.KEPT -> stringResource(R.string.promise_kept_title)
    Promise.Status.BROKEN -> stringResource(R.string.promise_broken_title)
    Promise.Status.WITHDRAWN -> stringResource(R.string.promise_withdrawn_title)
    // Without an end it never started, because the card does not hold money for long enough.
    Promise.Status.RELEASED, Promise.Status.CANCELLED ->
        stringResource(if (endsAt == null) R.string.promise_not_started_title else R.string.promise_released_title)
}

/** What a running promise asks of the user: keep Mori on, or turn it back on in time. */
@Composable
fun Promise.goal(now: Long): String =
    if (deadline != null) {
        stringResource(R.string.promise_deadline, time(deadline), dollars(amountCents))
    } else {
        stringResource(R.string.promise_until, time(endsAt ?: now))
    }

@Composable
private fun Confirm(
    title: String,
    text: String,
    confirm: String,
    dismiss: String,
    danger: Boolean = false,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = { Text(text) },
        confirmButton = {
            TextButton(
                onClick = {
                    onDismiss()
                    onConfirm()
                },
                colors = ButtonDefaults.textButtonColors(
                    contentColor = if (danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary,
                ),
            ) {
                Text(confirm)
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(dismiss) } },
    )
}

/** An email to the people behind Mori that already says which promise it is about. */
@Composable
private fun mailTo(contact: String, promise: Promise, subject: Int, body: Int) =
    "mailto:$contact?subject=${Uri.encode(stringResource(subject))}&body=${Uri.encode(stringResource(body, promise.id))}"

@Composable
private fun QuietLink(text: Int, enabled: Boolean = true, onClick: () -> Unit) {
    TextButton(
        onClick = onClick,
        enabled = enabled,
        contentPadding = PaddingValues(0.dp),
        colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurfaceVariant),
    ) {
        Text(stringResource(text), style = MaterialTheme.typography.bodyMedium, textDecoration = TextDecoration.Underline)
    }
}

/** Links side by side, wrapping where they do not fit. */
@Composable
private fun Links(content: @Composable () -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(20.dp)) { content() }
}

@Composable
private fun Headline(text: String, danger: Boolean = false) {
    Text(
        text,
        style = MaterialTheme.typography.headlineSmall,
        color = if (danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
    )
}

@Composable
private fun Details(text: String) {
    Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun MainButton(text: String, enabled: Boolean = true, onClick: () -> Unit) {
    Button(onClick, Modifier.fillMaxWidth().heightIn(min = 56.dp), enabled) {
        Text(text, style = MaterialTheme.typography.titleMedium)
    }
}

@Composable
private fun SideButton(text: String, enabled: Boolean = true, danger: Boolean = false, onClick: () -> Unit) {
    val color = if (danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary
    TextButton(
        onClick,
        Modifier.fillMaxWidth().heightIn(min = 48.dp),
        enabled,
        colors = ButtonDefaults.textButtonColors(contentColor = color),
    ) {
        Text(text)
    }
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
                contentPadding = PaddingValues(horizontal = 2.dp),
            ) {
                Text(label(choice), maxLines = 1, softWrap = false)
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
