package app.mori

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class GuardTest {

    private val guard = Guard()

    /** Shows [screen] for two looks in a row, which confirms it, and returns the second answer. */
    private fun show(screen: Screen, now: Long, fromChat: Boolean = false, viewer: Int? = null): Action {
        assertEquals(Action.LookAgain, guard.onScreen(screen, now, fromChat, viewer))
        return guard.onScreen(screen, now + 100, fromChat, viewer)
    }

    @Test
    fun aNewScreenNeedsTwoLooks() {
        assertEquals(Action.LookAgain, guard.onScreen(Screen.HOME, 0))
        assertEquals(Action.OpenMessages, guard.onScreen(Screen.HOME, 100))
    }

    @Test
    fun openingInstagramOnHomeGoesToMessages() {
        assertEquals(Action.OpenMessages, show(Screen.HOME, 0))
        assertEquals(Action.None, guard.onScreen(Screen.HOME, 500))
        assertEquals(Action.None, show(Screen.MESSAGES, 800))
    }

    @Test
    fun goingBackFromMessagesLeavesInstagram() {
        show(Screen.MESSAGES, 0)
        assertEquals(Action.LeaveInstagram, show(Screen.HOME, 1_000))
    }

    @Test
    fun tappingHomeGoesToMessages() {
        show(Screen.MESSAGES, 0)
        guard.onTap(1_000)
        assertEquals(Action.OpenMessages, show(Screen.HOME, 1_100))
    }

    @Test
    fun aFreshVisitStartsOverOnMessages() {
        show(Screen.MESSAGES, 0)
        guard.onLeftApp()
        assertEquals(Action.OpenMessages, show(Screen.HOME, 10_000))
    }

    @Test
    fun reelsTabGoesToMessages() {
        assertEquals(Action.OpenMessages, show(Screen.REELS_TAB, 0))
    }

    @Test
    fun theReelsTabOpensWhileTheLimitHasReelsLeft() {
        guard.scrollsLeft = 5
        assertEquals(Action.None, show(Screen.REELS_TAB, 0))
    }

    @Test
    fun theLastReelOfTheDayKeepsPlayingInTheReelsTab() {
        guard.scrollsLeft = 1
        show(Screen.REELS_TAB, 0)
        assertEquals(Action.CountReel, guard.onReelScroll(1, 2_000))
        assertEquals(Action.None, guard.onScreen(Screen.REELS_TAB, 2_100))
        assertEquals(Action.ReturnToReel(-1), guard.onReelScroll(2, 5_000))
        assertEquals(Action.None, guard.onScreen(Screen.REELS_TAB, 5_100))

        show(Screen.OTHER, 6_000)
        assertEquals(Action.OpenMessages, show(Screen.REELS_TAB, 8_000))
    }

    @Test
    fun theLastReelOfTheDayKeepsPlayingWithHomeOpen() {
        guard.homeOpen = true
        guard.scrollsLeft = 1
        show(Screen.REEL, 0)
        assertEquals(Action.CountReel, guard.onReelScroll(1, 2_000))
        assertEquals(Action.None, guard.onScreen(Screen.REEL, 2_100))

        show(Screen.OTHER, 6_000)
        assertEquals(Action.CloseReel, show(Screen.REEL, 8_000))
    }

    @Test
    fun aChatReelDoesNotOpenTheReelsTab() {
        show(Screen.REEL, 0, fromChat = true)
        assertEquals(Action.OpenMessages, show(Screen.REELS_TAB, 1_000))
    }

    @Test
    fun coversTheFeedWhenOpeningMessagesKeepsFailing() {
        var now = 0L
        repeat(Guard.MAX_REDIRECTS) {
            assertFalse(guard.redirectFailed)
            now += Guard.REDIRECT_GAP_MS
            guard.onScreen(Screen.HOME, now)
            guard.onScreen(Screen.HOME, now)
        }
        guard.onScreen(Screen.HOME, now + Guard.REDIRECT_GAP_MS)
        assertTrue(guard.redirectFailed)

        show(Screen.MESSAGES, now + 10_000)
        assertFalse(guard.redirectFailed)
    }

    @Test
    fun aReelPlaysWhileReelsAreAllowed() {
        assertEquals(Action.None, show(Screen.REEL, 0))
    }

    @Test
    fun aReelClosesWhenReelsAreOff() {
        guard.reelsAllowed = false
        assertEquals(Action.CloseReel, show(Screen.REEL, 0))
        assertEquals(Action.LookAgain, guard.onScreen(Screen.REEL, 300))
        show(Screen.OTHER, 1_000)
        assertEquals(Action.CloseReel, show(Screen.REEL, 2_000))
    }

    @Test
    fun theReelsTabStillGoesToMessagesWhenReelsAreOff() {
        guard.reelsAllowed = false
        assertEquals(Action.OpenMessages, show(Screen.REELS_TAB, 0))
    }

    @Test
    fun theOpeningScrollSetsTheReel() {
        show(Screen.REEL, 0)
        assertEquals(Action.None, guard.onReelScroll(4, 300))
        assertEquals(Action.None, guard.onReelScroll(4, 2_000))
        assertEquals(Action.ReturnToReel(-1), guard.onReelScroll(5, 2_500))
        assertEquals(Action.ReturnToReel(1), guard.onReelScroll(3, 3_000))
    }

    @Test
    fun withoutAnOpeningScrollTheFirstReelIsTheOne() {
        show(Screen.REEL, 0)
        assertEquals(Action.ReturnToReel(-1), guard.onReelScroll(1, 2_000))
    }

    @Test
    fun returnsAreSpacedOut() {
        show(Screen.REEL, 0)
        assertEquals(Action.ReturnToReel(-1), guard.onReelScroll(1, 2_000))
        assertEquals(Action.None, guard.onReelScroll(1, 2_100))
        assertEquals(Action.ReturnToReel(-1), guard.onReelScroll(1, 2_000 + Guard.RETURN_GAP_MS))
    }

    @Test
    fun theReelsTabHidingItsBarIsStillTheSameReel() {
        show(Screen.REELS_TAB, 0)
        guard.onReelScroll(0, 2_000)
        show(Screen.REEL, 2_100)
        assertEquals(Action.ReturnToReel(-1), guard.onReelScroll(1, 3_000))
    }

    @Test
    fun leavingTheReelForgetsIt() {
        show(Screen.REEL, 0)
        guard.onReelScroll(3, 200)
        show(Screen.OTHER, 5_000)
        show(Screen.REEL, 10_000)
        assertEquals(Action.None, guard.onReelScroll(0, 10_300))
        assertEquals(Action.None, guard.onReelScroll(0, 12_000))
    }

    @Test
    fun comingBackToTheSameReelRemembersIt() {
        show(Screen.REEL, 0, viewer = 1)
        guard.onReelScroll(7, 200, viewer = 1)
        guard.onLeftApp()
        show(Screen.REEL, 10_000, viewer = 1)
        // There is no free swipe right after coming back, and the way back ends at the opened reel.
        assertEquals(Action.ReturnToReel(-1), guard.onReelScroll(8, 10_300, viewer = 1))
        assertEquals(Action.None, guard.onReelScroll(7, 11_000, viewer = 1))
        assertEquals(Action.None, guard.onReelScroll(7, 12_000, viewer = 1))
    }

    @Test
    fun comingBackToAReelNeverSwipedGivesNoFreeSwipe() {
        show(Screen.REEL, 0, viewer = 1)
        show(Screen.OTHER, 5_000)
        show(Screen.REEL, 10_000, viewer = 1)
        assertEquals(Action.ReturnToReel(-1), guard.onReelScroll(1, 10_300, viewer = 1))
    }

    @Test
    fun anotherViewerIsAnotherReel() {
        show(Screen.REEL, 0, viewer = 1)
        guard.onReelScroll(7, 200, viewer = 1)
        show(Screen.OTHER, 5_000)
        // The scroll can arrive before the first look at the new screen.
        assertEquals(Action.None, guard.onReelScroll(3, 9_900, viewer = 2))
        show(Screen.REEL, 10_000, viewer = 2)
        assertEquals(Action.None, guard.onReelScroll(3, 12_000, viewer = 2))
        assertEquals(Action.ReturnToReel(-1), guard.onReelScroll(4, 12_500, viewer = 2))
    }

    @Test
    fun theReelsTabStartsOverOnEachVisit() {
        guard.scrollsLeft = 5
        show(Screen.REELS_TAB, 0, viewer = 1)
        guard.onReelScroll(1, 2_000, viewer = 1)
        show(Screen.OTHER, 5_000)
        show(Screen.REELS_TAB, 10_000, viewer = 1)
        assertEquals(Action.CountReel, guard.onReelScroll(1, 12_000, viewer = 1))
    }

    @Test
    fun aMissedOpeningDoesNotRunBackToTheFirstReel() {
        show(Screen.REEL, 0)
        assertEquals(Action.None, guard.onReelScroll(7, 2_000))
        assertEquals(Action.ReturnToReel(-1), guard.onReelScroll(8, 2_500))
        assertEquals(Action.None, guard.onReelScroll(7, 3_000))
    }

    @Test
    fun aDifferentShortIsCaught() {
        show(Screen.REEL, 0)
        assertEquals(Action.None, guard.onShortShown(7, 200))
        assertEquals(Action.None, guard.onShortShown(7, 2_000))
        assertEquals(Action.CloseReel, guard.onShortShown(9, 2_500))
        assertEquals(Action.LookAgain, guard.onShortShown(11, 3_000))
        // Back returned to a short opened earlier, so the player is still there.
        assertEquals(Action.CloseReel, guard.onShortShown(11, 2_500 + Guard.BACK_GAP_MS))
    }

    @Test
    fun theShortShownWhileOpeningIsTheOne() {
        show(Screen.REEL, 0)
        guard.onShortShown(7, 200)
        guard.onShortShown(9, 600)
        assertEquals(Action.None, guard.onShortShown(9, 2_000))
        assertEquals(Action.CloseReel, guard.onShortShown(7, 2_500))
    }

    @Test
    fun leavingTheShortsPlayerForgetsTheShort() {
        show(Screen.REEL, 0)
        guard.onShortShown(7, 200)
        show(Screen.OTHER, 5_000)
        show(Screen.REEL, 10_000)
        assertEquals(Action.None, guard.onShortShown(9, 10_200))
        assertEquals(Action.None, guard.onShortShown(9, 12_000))
    }

    @Test
    fun closingTheCommentsGivesNoFreeShort() {
        show(Screen.REEL, 0, viewer = 1)
        guard.onShortShown(7, 200)
        show(Screen.OTHER, 5_000)
        show(Screen.REEL, 10_000, viewer = 1)
        assertEquals(Action.None, guard.onShortShown(7, 10_100))
        assertEquals(Action.CloseReel, guard.onShortShown(9, 10_500))
    }

    @Test
    fun reelsCountUntilTheDayRunsOut() {
        show(Screen.REEL, 0)
        guard.onReelScroll(0, 200)
        guard.scrollsLeft = 2
        assertEquals(Action.CountReel, guard.onReelScroll(1, 2_000))
        assertEquals(Action.None, guard.onReelScroll(1, 2_100))
        assertEquals(Action.CountReel, guard.onReelScroll(2, 2_500))
        assertEquals(Action.ReturnToReel(-1), guard.onReelScroll(3, 3_000))
    }

    @Test
    fun goingBackToASeenReelIsFree() {
        show(Screen.REEL, 0)
        guard.onReelScroll(0, 200)
        guard.scrollsLeft = 2
        guard.onReelScroll(1, 2_000)
        guard.onReelScroll(2, 2_500)
        assertEquals(Action.None, guard.onReelScroll(1, 3_000))
        assertEquals(Action.None, guard.onReelScroll(0, 3_500))
    }

    @Test
    fun shortsCountUntilTheDayRunsOut() {
        show(Screen.REEL, 0)
        guard.onShortShown(7, 200)
        guard.scrollsLeft = 1
        assertEquals(Action.CountReel, guard.onShortShown(9, 2_000))
        assertEquals(Action.None, guard.onShortShown(9, 2_100))
        assertEquals(Action.CloseReel, guard.onShortShown(11, 2_500))
    }

    @Test
    fun homeStaysWhileItIsOpen() {
        guard.homeOpen = true
        assertEquals(Action.None, show(Screen.HOME, 0))
        show(Screen.MESSAGES, 1_000)
        assertEquals(Action.None, show(Screen.HOME, 2_000))
    }

    @Test
    fun withHomeOpenOnlyReelsFromChatsPlay() {
        guard.homeOpen = true
        assertEquals(Action.CloseReel, show(Screen.REEL, 0))
        show(Screen.OTHER, 1_000)
        assertEquals(Action.None, show(Screen.REEL, 2_000, fromChat = true))
        // Its comments cover the reply bar.
        assertEquals(Action.None, guard.onScreen(Screen.REEL, 3_000, fromChat = false))
        show(Screen.OTHER, 4_000)
        assertEquals(Action.CloseReel, show(Screen.REEL, 5_000))
    }

    @Test
    fun withHomeOpenReelsPlayWhileTheLimitHasSomeLeft() {
        guard.homeOpen = true
        guard.scrollsLeft = 5
        assertEquals(Action.None, show(Screen.REEL, 0))
    }

    @Test
    fun reelsFromChatsCloseWhenReelsAreOff() {
        guard.homeOpen = true
        guard.reelsAllowed = false
        assertEquals(Action.CloseReel, show(Screen.REEL, 0, fromChat = true))
    }

    @Test
    fun givesAReelTimeToCloseBeforeGoingBackAgain() {
        show(Screen.REEL, 0)
        assertTrue(guard.backOutOfReel(1_000))
        assertFalse(guard.backOutOfReel(1_500))
        assertTrue(guard.backOutOfReel(1_000 + Guard.BACK_GAP_MS))
    }
}
