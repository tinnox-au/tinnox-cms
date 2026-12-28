# Sound on screens (CMS-242)

Status: **AGREED by Michael on 27 December 2026**, all seven recommendations of section 12, as DEC-59 (`docs/decisions-2026-11.md`), which replaces part A of DEC-43 for the sound of videos. Pull requests 1 to 5 of section 13 are built: the setting, heartbeat version 4 on the server, the portal's Sound tab and Mute, and a player that sends version 4 and follows the setting. Every screen is muted until somebody turns its sound on, no Linux image can play sound yet (6a), and nobody has listened to a screen.

Read at `origin/main` `56cd9a16`; the table in section 2 at `933949c6`, with copied players merged. The first draft was checked against the code by a separate reviewer, and corrected. Section 8 was rewritten after that, from a test by the Raspberry Pi session.

**The design.** Each screen gets one mute state and one volume. Every screen is silent until somebody turns its sound on. The setting travels in the heartbeat reply, as emergency messages do, so a mute works within about 17 seconds on a screen that is reporting, also in the middle of a video, with no push. One zone of a layout is heard. An emergency message silences the video. The portal shows what the player reports, never that anybody hears it.

## 1. The setting

`{ muted: boolean, volume: 0..100 }`, one per screen. It is not part of a publication, so a change never shows "changes to push".

| Part | Proposal | Reason |
|---|---|---|
| Stored | On `display`: `sound_muted boolean NOT NULL DEFAULT true` and `sound_volume smallint NOT NULL DEFAULT 50`, checked to be 0 to 100 | It belongs to the screen, as its rotation does. Unmuting brings the old volume back |
| First volume | 50 | Sound turned on from a distance should not start at full strength. 100 is the file's own level; the CMS can only turn a file down. The player sets a level of (volume / 100) squared, so 50 should sound about half as loud; nobody has listened to it |
| Grant | `GRANT UPDATE (sound_muted, sound_volume) ON public.display TO tinnox_app` | `display` is granted column by column (`db/migrations/0006_stage_b_slice1.sql:53`) |
| API | `POST /api/displays/:id/mute`, with no body, and `PATCH /api/displays/:id/sound` with `muted`, `volume` or both | Mute must work when the licence has lapsed (section 7), which the general screen `PATCH` does not |
| Portal | A new tab, **Sound**, on the screen page, and a Mute button in the page's header while sound is on | Mute has to be quick to find. The slider saves when it is let go |

## 2. How it reaches the screen: heartbeat version 4

| Version | Report | Reply |
|---|---|---|
| 2 | version 1 and `emergency` | version 1 and `emergency` |
| 3, copied players | version 2 and `run` | the version 2 reply |
| **4, sound**, sent since player 0.14.0 | version 3 and `sound: "on" \| "muted" \| "blocked"` | the version 2 reply and `sound: { muted, volume }`, never null |

A heartbeat goes out every 13.5 to 16.5 s. Emergency messages use the same path: 8.4 s in the middle, 15.5 s at worst, on one development machine (`docs/portal-v2/stage-c-emergency.md` section 5.3).

**Places that depend on the heartbeat version**, read at `933949c6`, after copied players was merged (pull request 405). Lines are of that commit:

| Place | What copied players built | Version 4 needs | Where |
|---|---|---|---|
| `packages/delivery/src/browser/browser-route.ts:44` | A case each for 3 and 2; anything else is read as version 1 | A case for 4, or every version 4 report is refused | Pull request 2, built |
| `apps/api/src/routes/player.ts:969`, `:1122` | "2 or later" gets the emergency message | `sound` in the reply to version 4 or later only | Pull request 2, built |
| `packages/contracts/src/responses.ts:298` | Unchanged: the replies of versions 1 and 2; version 3 gets that of 2 | The new reply, or every API test of it fails | Pull request 2, built |
| `apps/player-web/src/platform/api.ts:498` | "2 or later" reads the version 2 reply | Its own reply schema: the version 2 schema refuses the whole reply because of `sound` | Pull request 5, built |
| `apps/player-web/src/core/heartbeat.ts:44`, `:77`, `:228` | The versions a player speaks are 1 to 3; 3 is what it starts with | 4 in the type, in the report it builds and as the start | Pull request 5, built |
| `apps/player-web/src/core/heartbeat.ts:49` | The reply is that of version 1 or 2 | The version 4 reply too, or `sound` does not reach the app | Pull request 5, built |
| `apps/player-web/src/core/heartbeat.ts:287` | A refused 3 goes to 2, **anything else to 1** | Steps 4, 3, 2, 1. Otherwise a refused 4 falls to 1 and loses emergency messages for an hour | Pull request 5, built |
| `apps/player-web/src/core/heartbeat.ts:121` | The note for a refused version knows 3, and calls anything else 2 | Its own words for 4: sound is off, messages go on | Pull request 5, built |
| `apps/player-web/src/app.ts:867`, `:1268` | "2 or later" follows the message; the diagnostics know 3 and 2, and call anything else 1 | The sound step, and the diagnostics text for 4 | Pull request 5, built |
| `tests/e2e/20-emergency-journey.spec.ts:774` | Expects version 3 of a real player | Expects 4 | Pull request 5, built |

Three more places need nothing: the run is read from any report that has one (`packages/domain/src/copy-detection.ts:63`), the emergency message a report names from any but version 1 (`packages/domain/src/delivery-state.ts:164`), and the list of screens an emergency message reached asks only whether the version is below 2 (`apps/api/src/routes/emergency.ts:190`).

**Rules for the build:**
- A report ignored for an old sequence number still gets the setting, as it gets the emergency message. Otherwise a mute never reaches one of two copied players. A report whose registration has ended gets "muted", with volume 0.
- A player whose reports are no longer accepted in version 4 goes silent, because the CMS could not mute it. It asks for version 4 again after an hour. So a rollback of the API, or a stray `400` on the way, can silence a screen for up to an hour after it is over.
- The API is deployed before any player that sends version 4.
- Reports from the Linux image update (CMS-196) also want a new version. It takes 5 and carries the fields of 4.

**What `muted: true` in the manifest now means.** The text in `docs/player-protocol-v1.md` section 5: *"`muted` is always `true` and says nothing about a screen's sound. A player keeps every video silent until the `sound` field of a version 4 heartbeat reply allows sound, and then follows the latest such reply, within the limits named there."* The manifest, its versions and the publish check for audio do not change.

## 3. What the screen reports

| Report | Meaning |
|---|---|
| `on` | The setting has sound on, and the browser has not refused it so far. An emergency message or the fault screen (section 5) does not change the word |
| `muted` | The setting is muted, or its volume is 0, or no setting has arrived yet |
| `blocked` | The setting has sound on, and the browser refused the last try, or the Linux image cannot play sound. The video plays on without sound |

- **Stored** as `display_delivery.reported_sound`, whose table grant already covers it. It is read only from a version 4 report of the screen's current player. Its check is the closed list alone: one tied to the version column would refuse every heartbeat after a rollback of the API. The screen's status gives it to the portal as `reportedSound`, `null` below version 4.
- **An old Linux image** hides its own mute flag from the page. After a visitor's touch it would report `on` and be silent. So an image that can play sound says so by a feature name (`sound-1`, as `touch-1` does), and the player reports `blocked` without it.
- **A refusal must never stop a video.** Today it fails the item (`apps/player-web/src/ui/presenter.ts:871`). The player starts every video muted, as today, and unmutes it in the moment it is shown, so the next video is never heard while it is prepared. Unmuting a video that may not have sound pauses it with no error, so the player checks after each unmute, and if needed mutes it, plays on and reports `blocked`. Each new video tries again.

The player cannot know whether the television is muted or has speakers, whether the file has a sound track, or whether the Linux player had a sound output when its browser started: without one, videos stay silent until the browser starts again, and the report still says `on`. The Sound tab uses the first case that fits:

| Case | What it says |
|---|---|
| No player, or none that has reported yet | That, and nothing about the sound |
| Not reporting | "This screen is not reporting. It keeps the last setting it received, and may still play sound." When its last report was below version 4: such a player plays videos without sound |
| Report below version 4 | This player cannot take a sound setting yet. If sound is on, it starts by itself after a player update |
| Setting and report differ (volume 0 counts as muted), or the report is too early to prove the last change | "Waiting for the screen. This normally takes less than 30 seconds." |
| `blocked` | "The browser on this screen does not allow sound. Videos play without it." Then what to do (section 9) |
| `muted` | "Muted. The player reports that it plays videos without sound." |
| `on` | "The player reports that sound is on. TINNOX CMS cannot tell whether anybody hears it: check the screen's speakers and its own volume." (The last part only for a person who may change the sound) |

A change of volume alone is not confirmed: the report carries no volume.

**A report can be too early.** A heartbeat says what the player did before its reply. After "on" and, some seconds later, "mute", the last report may still say `muted` while the screen plays. So a report from before a change proves nothing, and when the last report fits the new setting already, neither does the next one (`soundProvenFrom` in `apps/portal/src/lib/screenSound.ts`). A page that is open during the change knows this, also when the answer to the change was lost; one that is opened or reloaded in those seconds shows the player's last report.

## 4. Several zones

One zone is heard: the main zone, or the first zone in order whose list holds a video if the main zone's list holds none. The second half is for a kiosk whose main zone is a map.

The player works it out from the manifest, for the layout on screen now, and not item by item: while the main zone shows a picture between two videos, no other zone takes over. A video outside its dates still counts. The setting also applies to the next video, which is loaded early. The Sound tab and the layout editor say the rule in one line.

## 5. Emergency messages

While a message is active the video is silent, whether or not the message can be drawn, and sound comes back when it ends. Web pages are stopped at the same point today (`apps/player-web/src/app.ts:690`). The messages themselves stay silent. The same rule holds behind the full-screen fault screen, which shows when the main zone fails as a whole while another zone's video plays on (Michael, 27 December 2026).

## 6. No network, or a restart

- **The network drops while playing:** the last setting stays. A mute made in the CMS does not arrive until a heartbeat succeeds again. Going silent at every network fault would be worse.
- **The player restarts without a network:** silent until the first reply.

The Linux kiosk restarts its browser every night at 03:30 (`infra/player-image/README.md` 17.5). With a network the first reply comes within seconds. Without one, the kiosk is silent until the network is back. Storing the last setting would close that gap, but it is a new stored record, which takes two Linux releases (`docs/linux-player-update-design.md` section 7.3), and it can bring back sound that somebody has muted since. Silence is the safer mistake, and the record can be added later.

## 7. Who may change it

- **Role:** Editor, Admin and Owner, with the existing key `screen.setup`. A Viewer sees the setting and has no controls.
- **Audit:** one row per change, in the same transaction: a new action `display.sound` with the closed detail `{ muted, volume }`, the values after the change. A request that changes nothing writes nothing.
- **After a licence has lapsed: muting works, everything else does not.** Screens go on playing for at least 30 days after the customer is told, and staff must be able to stop the noise. This fits the approved rule for that time, "look and remove": the mute route is `always`, the sound route `active`.

## 8. Web pages in a layout

A full-screen web page on the Linux player has a browser of its own, which stays muted. A web page in a layout, on a turned screen, or on a screen with a content rectangle runs in a frame inside the player's own browser. Two things keep it silent today: the browser's `--mute-audio` flag, and Chromium's rule against sound without a click. Our videos need the flag gone and the rule lifted for the player. Chromium then lifts it for the frames too, although we refuse them that permission by name.

**Tested on 27 December by the Raspberry Pi session**, with the image's own Chromium 156 in a container that records the sound, not on a device. With the flag gone and the rule lifted for the player's address, our video was heard without a click. So was the page in the frame, in all four ways tried. **The CMS mute did not help:** the page was heard while our own video was muted. With the flag gone and nothing else changed, neither was heard.

| Option | Result of the test | Cost |
|---|---|---|
| A. The image with sound shows no web pages in frames (the build switch `web_frame: n` exists) | Videos heard, the page's address blocked | On that image those pages show their fallback image. Touch kiosk images lose nothing: they have no web pages today. It is a second kind of ordinary image; how image updates keep the two apart is not worked out |
| B. Accept that such a page may be heard | The page was heard | Threat row W8 (`docs/portal-v2/stage-c-web-pages.md`) gets worse, with a new residual beside RES-129. Nobody can mute the page from the CMS |
| C. Do not lift the rule. The image writes a high "media engagement" score for the player's address into the fresh browser profile | Videos heard, the page refused in all four ways, in three runs | The score is Chromium's internal data, not a documented setting. If an update of Chromium ignores it, our videos go silent; the page does not become loud. One protection instead of two |

**Recommended: A for the first image with sound**, used on screens that show no web pages in a layout. Every other screen keeps today's silent image, and the portal says so (section 9). C only when a customer needs sound and such pages on one screen. Not B. One artificial click after each start of the browser is another way to do C, and passed the same test, but it needs a new program and the right moment (`docs/linux-player-sound.md`, https://github.com/tinnox-au/tinnox-cms/pull/396). In every option the image's build checks that require `--mute-audio` change, which needs Michael's word.

## 9. A customer's own Chrome

Chrome refuses sound until somebody allows it. On the screen's computer: open the site settings from the icon beside the player's address, set **Sound** to **Allow**, and reload the page. One click on the page also works, but should last only until the browser is closed. Starting Chrome with `--kiosk` does not help. Managed computers can use Chrome's policy `AutoplayAllowlist`.

The portal shows these steps when a browser player reports `blocked`, with one warning: a web page in a layout can then be heard too, and the CMS cannot mute it. For a Linux device it says instead: "This device's system image cannot play sound yet. Contact TINNOX."

## 10. Later, and why

- **Mute per video:** needs a manifest version and two Linux releases; first in the next round.
- **Choice per zone:** the same cost; the fixed rule covers the common case.
- **Quiet hours:** the server can send them in the same field; second in the next round.
- **Bulk mute:** the screens list already runs bulk actions; soon after this round.
- **Sound mark in Media, and a warning for Dolby and ALAC sound:** needs a stored result from the media worker, which CMS-205 is changing now.
- **Audio files:** a new kind of upload with its own security review.
- **Loudness levelling:** the worker would have to decode customers' sound; only if customers complain.
- **Captions:** need a decision on accessibility; until then, captions drawn into the picture.

## 11. What nobody has tested

- Whether anybody hears the sound of a real Raspberry Pi. On the bench Pi Chromium ran the HDMI sound card on one port, but nobody has listened yet. The other port, a cable pulled during a video and a screen without speakers are open. The test of section 8 ran in a container with a virtual sound device (`docs/linux-player-sound.md`, https://github.com/tinnox-au/tinnox-cms/pull/396).
- `AutoplayAllowlist` in a customer's own Chrome.
- Browser behaviour outside one Mac with Chrome 159 without a window. Nobody walked through the menu steps of section 9.
- The delay on a real screen and network, and how even the volume steps sound.
- What accessibility rules and music licences ask of a sign with sound. The research found sources; nobody checked them a second time.

## 12. Questions for Michael, and the answer

**Answered on 27 December 2026: "Yes, all seven".** Each recommendation below is therefore the decision. Whether the first screens have speakers (question 2) is still to be found out.

1. **Is this the right first round:** on or off, volume and mute per screen, every screen silent until somebody turns sound on, one zone heard? *Recommended: yes.*
2. **Which screens need sound first:** touch kiosks, other Linux screens, or customers' own Chrome? Do they have speakers? *Recommended: Linux kiosks without web pages in a layout, touch kiosks included: the first image with sound suits them. The wayfinding kiosk design assumes a silent device and would change. For a public kiosk, accessibility rules may ask for a way to stop the sound at the kiosk itself (not checked).*
3. **Web pages in a layout on a Linux screen: may they be heard?** *Recommended: no. The first image with sound shows the fallback image in their place (A), and is used only on screens without such pages. A way to have both passed a first test (C); build it when a customer needs it.*
4. **In a customer's own Chrome, do you accept that such a page can be heard once the customer allows sound?** *Recommended: yes, with the warning in the steps, as a recorded residual.*
5. **May Editors change sound, and may staff still mute, but nothing more, after a licence has lapsed?** *Recommended: yes to both.*
6. **No network: may a screen that restarts stay silent until it reaches the server, and may an offline screen keep playing sound although somebody muted it in the CMS?** *Recommended: yes to both, the second as a recorded residual.*
7. **Does an emergency message silence the video?** *Recommended: yes.*

**A yes also approves**, because the project's rules ask for it by name: two migrations with three new columns; the `UPDATE` grant of section 1; the audit action `display.sound`; the residuals of questions 4 and 6, with Michael as owner; the image feature name `sound-1`; new wording for W8; the decision that replaces part A of DEC-43. The image's changed build checks come back to Michael with the result from the Pi.

## 13. Build plan

| # | Pull request | Touches | Waits for |
|---|---|---|---|
| 1 | Built: the setting: migration, two routes, audit action, screen data; the new decision | `db/migrations`, `packages/contracts`, `packages/domain`, `apps/api`, the words for the new action in `apps/portal/src/lib/activity.ts` | Michael's answers |
| 2 | Built: heartbeat version 4: contract, reply, reported state with its migration, status, protocol text | `db/migrations`, `packages/contracts`, `packages/delivery`, `packages/domain`, `apps/api`, `docs/player-protocol-v1.md` | 1; copied players merged. Not beside CMS-196 |
| 3 | Built: portal: Sound tab, Mute in the header, one line in the layout editor, and "Screens always play video without sound" in Media | `apps/portal`, `docs/manual-test-plan.md` | 2 |
| 4 | Built: player groundwork, switched off: one zone heard, live volume and mute, playing on after a refusal, silence under a message (session `sound-player`) | `apps/player-web` | Merged: pull request 395. A layout that a schedule names (378, merged) needs the one-zone rule too |
| 5 | Built: player: sends version 4, follows the reply, reports its state, `blocked` without `sound-1`; one shared sound output, with a test of what happens when a browser refuses sound; the other points below. Still open: the residual for an offline screen | `apps/player-web`, the feature name in `packages/player-state` and `apps/player-supervisor` | 2 and 4 |
| 6a | A Linux image with sound and without web pages in frames: sound allowed, `sound-1`, changed build checks (session `sound-linux-pi`) | `infra/player-image` | CMS-164 merged; question 3; Michael's word on the checks |
| 6b | Only when a customer needs it: sound together with web pages in frames (option C); W8 | `infra/player-image`, `docs` | 6a and a yes from Michael |
| 7 | Proof: an end-to-end test of a mute in the middle of a video | `tests/e2e` | 3 and 5 |

- **For pull request 5, found while 4 and the Linux test were done.** Built.
  - A sound output that breaks during a video can leave later videos standing still, with no error. A video with sound whose time does not move is played muted, and sound is tried again after more than 5 seconds.
  - A zone hidden by a change of canvas or rotation is silenced at once, not when its video ends.
  - **All videos go through one Web Audio output** (Michael, 27 December 2026). On the bench Pi the HDMI output can be opened only once at a time, and Chromium keeps one for each form of sound for 5 seconds. So a stereo video and one with 5.1 sound within that time leave one of them silent, with no error (`docs/linux-player-sound.md` section 4). The shared output was tried with a test page on the Pi, not with the player. When a browser refuses sound, the picture plays on (`apps/player-web/src/sound.process.test.ts`).
  - A video behind the full-screen fault screen is silent (section 5).
  - AC-3, E-AC-3 and ALAC sound plays silent on the Linux player, with no error, so the report says `on`.
- **Release order:** the API with the portal, then the player, then the image on the bench Pi, where a person listens. No release switch is needed: the portal says when a player cannot take the setting yet.
- **Migration numbers:** take one only when the pull request is ready. The setting is 0039, the reported state 0042.
