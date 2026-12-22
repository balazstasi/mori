package app.mori

import org.junit.Assert.assertEquals
import org.junit.Test

class InstagramViewTest {

    private val width = 1080
    private val height = 2400
    private val window = Box(0, 0, width, height)

    // Bottom bar of the current Instagram layout, with Messages as a tab.
    private fun tabs(selected: String, selectChild: Boolean = false): List<ViewNode> {
        val ids = listOf("feed_tab", "clips_tab", "direct_tab", "search_tab", "profile_tab")
        return ids.flatMapIndexed { i, id ->
            val box = Box(i * 216, 2250, (i + 1) * 216, 2400)
            val icon = Box(box.left + 80, 2290, box.left + 136, 2346)
            listOf(
                ViewNode(id, box, selected = id == selected && !selectChild),
                ViewNode("tab_icon", icon, selected = id == selected && selectChild),
            )
        }
    }

    private fun fullScreen(id: String) = ViewNode(id, Box(0, 0, width, 2250))

    private fun screenOf(vararg nodes: List<ViewNode>) =
        InstagramView(nodes.toList().flatten(), window).screen()

    @Test
    fun homeMarksAChildOfItsTab() {
        assertEquals(Screen.HOME, screenOf(tabs("feed_tab", selectChild = true)))
    }

    @Test
    fun homeWithoutASelectedTabHasTheLogo() {
        // Instagram 455 marks nothing selected on Home.
        val logo = ViewNode("title_logo", Box(380, 90, 700, 200))
        assertEquals(Screen.HOME, screenOf(tabs(selected = ""), listOf(logo)))
    }

    @Test
    fun homeTitledForYouHasTheHeart() {
        // Instagram 460 on opening: no logo, and still nothing selected.
        val title = ViewNode("title_text", Box(410, 82, 640, 151))
        val heart = ViewNode("news_tab", Box(954, 63, 1080, 210))
        assertEquals(Screen.HOME, screenOf(tabs(selected = ""), listOf(title, heart)))
    }

    @Test
    fun postsWithoutTheLogoAreNotHome() {
        val post = ViewNode("row_feed_photo_profile_name", Box(150, 400, 600, 460))
        assertEquals(Screen.OTHER, screenOf(tabs(selected = ""), listOf(post)))
    }

    @Test
    fun aTextBoxMeansAChatNotHome() {
        val composer = ViewNode("row_thread_composer_edittext", Box(0, 2100, width, 2200), editable = true)
        assertEquals(Screen.OTHER, screenOf(tabs("feed_tab", selectChild = true), listOf(composer)))
    }

    @Test
    fun reelsTabWithItsViewer() {
        assertEquals(Screen.REELS_TAB, screenOf(tabs("clips_tab"), listOf(fullScreen("clips_viewer_view_pager"))))
    }

    @Test
    fun reelsTabWhileItsBottomBarIsHidden() {
        assertEquals(Screen.REEL, screenOf(listOf(fullScreen("clips_viewer_view_pager"))))
    }

    @Test
    fun reelFromAChatKeepsItsReplyBarEvenUnderTheReelsTab() {
        val replyBar = ViewNode("reply_bar_edittext", Box(0, 2100, width, 2200), editable = true)
        assertEquals(
            Screen.REEL,
            screenOf(tabs("clips_tab"), listOf(fullScreen("clips_viewer_view_pager"), replyBar)),
        )
    }

    @Test
    fun storiesAreNotReels() {
        assertEquals(Screen.OTHER, screenOf(listOf(fullScreen("reel_viewer_media_container"))))
    }

    @Test
    fun aSmallReelPreviewIsNotTheViewer() {
        val preview = ViewNode("clips_video_container", Box(0, 600, 540, 1200))
        assertEquals(Screen.OTHER, screenOf(listOf(preview)))
    }

    @Test
    fun messagesTab() {
        assertEquals(Screen.MESSAGES, screenOf(tabs("direct_tab")))
    }

    @Test
    fun inboxWithoutAMessagesTab() {
        val inbox = ViewNode("inbox_refreshable_thread_list_recyclerview", Box(0, 300, width, 2250))
        assertEquals(Screen.MESSAGES, screenOf(listOf(inbox)))
    }

    @Test
    fun theUnreadBadgeIsNotTheInbox() {
        val badge = ViewNode("inbox_badge", Box(500, 2260, 540, 2300))
        assertEquals(Screen.HOME, screenOf(tabs("feed_tab", selectChild = true), listOf(badge)))
    }

    @Test
    fun exploreGridUnderTheSearchTab() {
        val tile = ViewNode("image_button", Box(0, 300, 360, 660), desc = "Reel by someone at row 1, column 1")
        assertEquals(Screen.EXPLORE, screenOf(tabs("search_tab"), listOf(tile)))
    }

    @Test
    fun searchResultsStayUsable() {
        val result = ViewNode("row_search_user_container", Box(0, 300, width, 450), desc = "someone")
        assertEquals(Screen.OTHER, screenOf(listOf(result)))
    }

    @Test
    fun hidesHomeAndReelsWhenMessagesHasItsOwnTab() {
        val view = InstagramView(tabs("direct_tab"), window)
        assertEquals(listOf("feed_tab", "clips_tab"), view.feedTabs().map { it.id })
    }

    @Test
    fun leavesReelsTappableWhileTheLimitHasReelsLeft() {
        val view = InstagramView(tabs("direct_tab"), window)
        assertEquals(listOf("feed_tab"), view.feedTabs(reelsTabOpen = true).map { it.id })
    }

    @Test
    fun leavesHomeTappableWhileHomeIsOpen() {
        val view = InstagramView(tabs("direct_tab"), window)
        assertEquals(listOf("clips_tab"), view.feedTabs(homeOpen = true).map { it.id })
    }

    @Test
    fun keepsHomeTappableWhenItIsTheWayToMessages() {
        val oldTabs = tabs("feed_tab").filterNot { it.id == "direct_tab" }
        val view = InstagramView(oldTabs, window)
        assertEquals(listOf("clips_tab"), view.feedTabs().map { it.id })
    }

    @Test
    fun feedAreaSitsBetweenTheBars() {
        val searchBar = ViewNode("action_bar_search_edit_text", Box(40, 120, 1040, 250))
        val view = InstagramView(tabs("search_tab") + searchBar, window)
        assertEquals(Box(0, 250, width, 2250), view.feedArea())
    }

    @Test
    fun aFloatingBottomBarLeavesGaps() {
        val bar = listOf("feed_tab", "clips_tab", "direct_tab").mapIndexed { i, id ->
            ViewNode(id, Box(60 + i * 320, 2200, 60 + (i + 1) * 320, 2330))
        }
        val left = Box(0, 2200, 60, 2330)
        val right = Box(1020, 2200, width, 2330)
        val view = InstagramView(bar, window)
        assertEquals(listOf(left, right, Box(0, 2330, width, height)), view.gapsAroundTabs(height))
        // The phone's own buttons start right under the bar.
        assertEquals(listOf(left, right), view.gapsAroundTabs(2330))
    }

    @Test
    fun aBottomBarAcrossTheScreenLeavesNoGaps() {
        assertEquals(emptyList<Box>(), InstagramView(tabs("feed_tab"), window).gapsAroundTabs(height))
    }

    @Test
    fun storiesEndWhereTheirRowEnds() {
        val topBar = ViewNode("action_bar_left_button", Box(0, 97, 124, 243))
        val stories = listOf(
            ViewNode("outer_container", Box(0, 242, 292, 614)),
            ViewNode("avatar_image_view", Box(35, 308, 256, 529)),
        )
        val view = InstagramView(tabs("feed_tab") + topBar + stories, window)
        assertEquals(614, view.storiesBottom())
        assertEquals(Box(0, 243, width, 2250), view.feedArea())
    }

    @Test
    fun storiesScrolledAwayAreGone() {
        // Posts lower down use the same container name, but no story avatar sits inside them.
        val post = ViewNode("outer_container", Box(0, 300, width, 900))
        val view = InstagramView(tabs("feed_tab") + post, window)
        assertEquals(null, view.storiesBottom())
    }

    @Test
    fun aReelWithAReplyBarIsFromAChat() {
        val replyBar = ViewNode("reply_bar_container_scroll_view", Box(0, 2100, width, 2200))
        assertEquals(true, InstagramView(listOf(fullScreen("clips_viewer_view_pager"), replyBar), window).isChatReel())
        assertEquals(false, InstagramView(listOf(fullScreen("clips_viewer_view_pager")), window).isChatReel())
    }

    @Test
    fun recognizesTheReelPager() {
        assertEquals(true, Instagram.isReelPager("clips_viewer_view_pager"))
        assertEquals(false, Instagram.isReelPager("reel_viewer_pager"))
    }

    @Test
    fun instagramInTheTopHalfOfASplitScreen() {
        val half = Box(0, 0, width, 1190)
        val bar = listOf("feed_tab", "clips_tab", "direct_tab").mapIndexed { i, id ->
            ViewNode(id, Box(i * 360, 1050, (i + 1) * 360, 1190), selected = id == "feed_tab")
        }
        val home = InstagramView(bar, half)
        assertEquals(Screen.HOME, home.screen())
        assertEquals(listOf("feed_tab", "clips_tab"), home.feedTabs().map { it.id })
        assertEquals(Box(0, 0, width, 1050), home.feedArea())

        val reel = ViewNode("clips_viewer_view_pager", Box(0, 0, width, 1190))
        assertEquals(Screen.REEL, InstagramView(listOf(reel), half).screen())
    }

    @Test
    fun instagramInTheBottomHalfOfASplitScreen() {
        val half = Box(0, 1210, width, height)
        val logo = ViewNode("title_logo", Box(380, 1230, 700, 1340))
        val view = InstagramView(tabs(selected = "") + logo, half)
        assertEquals(Screen.HOME, view.screen())
        assertEquals(Box(0, 1340, width, 2250), view.feedArea())
    }

    @Test
    fun theReelPagerTellsViewersApart() {
        val pager = ViewNode("clips_viewer_view_pager", Box(0, 0, width, 2250), key = 42)
        assertEquals(42, InstagramView(listOf(pager), window).reelPager())
        assertEquals(null, InstagramView(tabs("direct_tab"), window).reelPager())
    }
}
