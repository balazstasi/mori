package app.mori

/** What the service does next. */
sealed interface Action {
    data object None : Action

    /** Look at the screen again soon, because the last look may have caught a transition. */
    data object LookAgain : Action

    data object OpenMessages : Action

    data object LeaveInstagram : Action

    /** Scroll the reel viewer one page back (-1) or forward (+1), toward the reel that was opened. */
    data class ReturnToReel(val direction: Int) : Action

    /** Close the reel or short viewer, because single reels are off or scrolling on is not allowed. */
    data object CloseReel : Action

    /** The user scrolled on to a reel or short not seen yet, and it used up one of the day's scrolls. */
    data object CountReel : Action
}

/**
 * Decides what to do about each Instagram screen and each reel swipe. It takes plain values and
 * times, so the rules run in unit tests. [GuardService] does the reading and the acting.
 */
class Guard {

    /** The screen two looks in a row agreed on. */
    var screen: Screen? = null
        private set

    /** Opening Messages did not move Instagram off a feed, so the feed gets covered instead. */
    var redirectFailed = false
        private set

    /** Whether a reel or short opened on its own may play. The service sets it from the app's switch. */
    var reelsAllowed = true

    /** How many more reels or shorts the user may scroll on to today. The service sets it from the daily limit. */
    var scrollsLeft = 0

    /**
     * Whether Instagram's Home stays open instead of going to Messages. Its feed is full of reels, so
     * while it is open only reels from chats play, unless the day's limit has some left.
     */
    var homeOpen = false

    private var candidate: Screen? = null
    private var sawMessages = false
    private var lastTapAt = NEVER
    private var lastRedirectAt = NEVER
    private var redirects = 0

    private var reelSince = NEVER
    // The pages of the reel viewer the user has seen, which they may scroll between freely.
    private var firstSeen = NO_PAGE
    private var lastSeen = NO_PAGE
    private var lastReturnAt = NEVER
    private var lastBackAt = NEVER
    private var currentShort: Int? = null

    // The reel viewer the pages belong to. It outlives the visit, so a look at a profile or the
    // notification shade does not make the reel on screen count as a newly opened one.
    private var viewer: Int? = null
    private var sawReelsTab = false
    private var hadScrollsLeft = false
    private var openedFromChat = false

    fun onLeftApp() {
        screen = null
        candidate = null
        sawMessages = false
        lastTapAt = NEVER
        lastRedirectAt = NEVER
        redirects = 0
        redirectFailed = false
        endReel()
    }

    fun onTap(now: Long) {
        lastTapAt = now
    }

    /**
     * [fromChat] says the reel on screen was opened from a chat. [viewer] is the key of the view
     * that pages through the reels or shorts.
     */
    fun onScreen(seen: Screen, now: Long, fromChat: Boolean = false, viewer: Int? = null): Action {
        if (seen.isReel) enterReel(viewer, now)
        if (seen != screen) {
            // Screens flicker while they change, so a new screen counts once two looks in a row agree.
            if (seen != candidate) {
                candidate = seen
                return Action.LookAgain
            }
            screen = seen
        }
        candidate = null
        if (seen.isReel) {
            if (seen == Screen.REELS_TAB) sawReelsTab = true
            // Comments can hide the reply bar that marks a chat's reel, so seeing it once is enough.
            openedFromChat = seen == Screen.REEL && (fromChat || openedFromChat)
            // The day's last reel may be watched to its end. Only the next swipe is stopped.
            if (scrollsLeft > 0) hadScrollsLeft = true
        } else {
            endReel()
        }

        return when (seen) {
            Screen.MESSAGES -> {
                sawMessages = true
                redirects = 0
                redirectFailed = false
                Action.None
            }
            Screen.HOME -> if (homeOpen) Action.None else onHome(now)
            // The Reels tab is a feed of reels, so it opens only while the day's limit has some left.
            Screen.REELS_TAB -> if (hadScrollsLeft) Action.None else openMessages(now)
            Screen.REEL -> if (reelMayPlay()) Action.None else closeReel(now)
            else -> Action.None
        }
    }

    /** [viewer] is the key of the view that scrolled, as in [onScreen]. */
    fun onReelScroll(index: Int, now: Long, viewer: Int? = null): Action {
        if (index < 0) return Action.None
        enterReel(viewer, now)
        if (now - reelSince < OPENING_MS) {
            // The viewer scrolls itself to the chosen reel while it opens. That is not the user.
            firstSeen = index
            lastSeen = index
            return Action.None
        }
        // No scroll while opening means the viewer opened on its first page. One swipe cannot get
        // further than the second, so a later page means the opening was missed. Start from there,
        // because going back to the first page would run past the reel the user opened.
        if (firstSeen == NO_PAGE) {
            firstSeen = if (index > 1) index else 0
            lastSeen = firstSeen
        }
        if (index in firstSeen..lastSeen) return Action.None
        if (scrollsLeft > 0) {
            scrollsLeft--
            if (index > lastSeen) lastSeen = index else firstSeen = index
            return Action.CountReel
        }
        if (now - lastReturnAt < RETURN_GAP_MS) return Action.None
        lastReturnAt = now
        return Action.ReturnToReel(if (index > lastSeen) -1 else 1)
    }

    /**
     * YouTube's Shorts player has no page numbers to follow, so it is followed by which short is on
     * screen. YouTube reuses the views of shorts, so one seen before cannot be told apart and every
     * change counts.
     */
    fun onShortShown(short: Int, now: Long): Action {
        if (reelSince == NEVER) reelSince = now
        // The first short seen, or the last one seen while the player opens, is the one the user chose.
        if (currentShort == null || now - reelSince < OPENING_MS) {
            currentShort = short
            return Action.None
        }
        if (short == currentShort) return Action.None
        if (scrollsLeft > 0) {
            scrollsLeft--
            currentShort = short
            return Action.CountReel
        }
        return closeReel(now)
    }

    /**
     * Whether to press Back now to close the viewer. Back can do something else first, such as
     * return to a short opened earlier, so it may be pressed again once the viewer had time to close.
     */
    fun backOutOfReel(now: Long): Boolean {
        if (now - lastBackAt < BACK_GAP_MS) return false
        lastBackAt = now
        return true
    }

    private fun closeReel(now: Long): Action = if (backOutOfReel(now)) Action.CloseReel else Action.LookAgain

    private fun reelMayPlay() = reelsAllowed && (openedFromChat || !homeOpen || hadScrollsLeft)

    // Messages acts as Instagram's first screen, so going back from it onto Home leaves Instagram.
    // A tap shortly before means the user pressed Home, which only happens when Home is the way to Messages.
    private fun onHome(now: Long): Action {
        val tapped = now - lastTapAt < TAP_WINDOW_MS
        if (!sawMessages || tapped) return openMessages(now)
        if (now - lastRedirectAt < REDIRECT_GAP_MS) return Action.None
        lastRedirectAt = now
        return Action.LeaveInstagram
    }

    private fun openMessages(now: Long): Action {
        if (now - lastRedirectAt < REDIRECT_GAP_MS) return Action.None
        if (redirects >= MAX_REDIRECTS) {
            redirectFailed = true
            return Action.None
        }
        redirects++
        lastRedirectAt = now
        return Action.OpenMessages
    }

    private fun enterReel(viewer: Int?, now: Long) {
        if (reelSince != NEVER) return
        if (viewer != null && viewer == this.viewer) {
            // Back in the same viewer. It is not opening, so every scroll from here on is the user's.
            reelSince = now - OPENING_MS
            return
        }
        this.viewer = viewer
        reelSince = now
        firstSeen = NO_PAGE
        lastSeen = NO_PAGE
    }

    private fun endReel() {
        reelSince = NEVER
        lastReturnAt = NEVER
        lastBackAt = NEVER
        currentShort = null
        hadScrollsLeft = false
        openedFromChat = false
        // The Reels tab keeps its viewer but loads new reels into it, so its pages say nothing later.
        if (sawReelsTab) viewer = null
        sawReelsTab = false
    }

    companion object {
        const val OPENING_MS = 1_000L
        const val RETURN_GAP_MS = 350L
        const val BACK_GAP_MS = 2_000L
        const val REDIRECT_GAP_MS = 1_500L
        const val TAP_WINDOW_MS = 1_500L
        const val MAX_REDIRECTS = 3

        private const val NEVER = Long.MIN_VALUE / 2
        private const val NO_PAGE = -1
    }
}
