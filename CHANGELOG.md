# Changelog

## Unreleased

### Added

- **Promise.** Add a card once on a page run by Stripe, at no cost. Then stake $5 to $100 on keeping Mori on for 1, 3 or 5 days, or 1 to 4 weeks. Mori's switches and limits lock until then. For 1 to 5 days, the amount is put on hold and released if kept; for 1 to 4 weeks, nothing is held and the saved card is charged if broken. Keep the promise and you pay nothing. Break it and Tasisoftware SRL, the company behind Mori, gets the money. EU, EEA and UK consumers can withdraw and pay for the time used. Builds show it once `mori.promiseUrl` names a promise server.

### Changed

- Home now lists one row per app (name, what is blocked or today's count, and an on/off switch) and a Promise row, instead of one scrolling screen. Tapping a row opens that app's settings or Promise on its own page.
- The setup card only shows on Home while Mori is off in Accessibility, and disappears once it is on. While a promise runs, locked switches stay visibly on with a lock icon.
- Mori now has the internet permission. It only uses it for Promise, to add a card and make promises.

## 0.3.1 (2026-12-22)

### Fixed

- Tapping **Turn on** in the setup card no longer crashes Mori.
- Instagram's Home is recognized when it is titled "For you" instead of showing the logo, as Instagram 460 can do on opening. The feed used to stay open.
- The last reel of the daily limit plays to its end. Mori used to leave the Reels tab as soon as it was counted.
- When Back does not close the Shorts player, for example because it returns to a short opened earlier, Mori presses it again. It used to give up, and scrolling on was then free.
- Mori remembers which reel you opened when you look at a profile or the notification shade and come back. It used to allow a free swipe, or scroll back past the reel. Closing a short's comments no longer allows a free swipe either.
- The rules work in split screen, where Mori used to miss Instagram's and YouTube's screens.
- With **Home** set to Stories or Feed, a reel from a chat stays open when you swipe on it or open its comments.
- The feed no longer shows around Instagram 460's floating bottom bar while it is covered.
- Covers no longer stay on screen when you switch from Instagram or YouTube straight to Mori, or when another app shows a pop-up.

## 0.3.0 (2026-11-18)

### Changed

- The app ID is now `io.github.balazstasi.mori`. The old ID, `app.mori`, looked like the domain `mori.app`, which belongs to someone else, and F-Droid rejects app IDs that match another owner's domain. Android treats the new ID as a different app, so uninstall Mori 0.2.1 or older before installing this one, then turn Mori on in Accessibility again. Settings start over.

## 0.2.1 (2026-11-18)

### Changed

- Release builds are reproducible. The APK no longer records the git state of the checkout, so a build from any clone of a tag matches the signed release, and F-Droid can ship the same signed APK as GitHub.
- The repository has a store listing in `fastlane/metadata` for F-Droid and IzzyOnDroid.

## 0.2.0 (2026-11-18)

### Added

- Instagram **Home** setting with three choices: **Off** sends Home to Messages as before, **Stories** opens Home with only its row of stories, and **Feed** opens all of Home.
- While Home is open, only reels from chats play. A reel tapped in the feed closes with "Only reels from chats", unless the daily scroll limit has reels left.

### Fixed

- The cover over Instagram's Home feed starts below the top bar instead of at the top of the screen. Mori could not see the old top bar views on Instagram 455.

### Changed

- `scripts/install-debug.sh` installs the debug build for the current user only, so it no longer lands in work or dual app profiles.

## 0.1.0 (2026-11-15)

The first release.

- Instagram opens straight to Messages. The home feed, the Reels tab and the Explore grid are covered, and you cannot scroll on from a reel someone sends you.
- YouTube's Shorts button is covered, and you cannot scroll on from a short you open.
- Single reels and shorts can be switched off, so they close as they open.
- A daily scroll limit per app, from 10 to 300.
