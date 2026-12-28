# Sound on the Linux player: what works, and the smallest image change (CMS-242)

Status: **PROPOSAL**, 27 December 2026. No image is changed. Michael took decision 1 of section 9 on that day; decisions 2 to 4 are open. The CMS and player side is `docs/sound-on-screens-design.md` (pull request 394).

Read at `origin/main` `56cd9a16`. Tested with the root file system of the field image of commit `f6e2148fc863`: Chromium 156.0.8078.159, ALSA 1.2.14, kernel 6.18.65. That was in a container. Sections 5 and 8 have the first measurements on the bench Pi, of 27 December. **Nobody has listened yet**, so nothing here shows that anybody hears anything over HDMI.

## 1. Short answers

| Question | Answer |
|---|---|
| Does the image's Chromium decode AAC in MP4? | **Yes**, and MP3, Opus and FLAC in MP4 |
| And AC-3, E-AC-3 and ALAC? | **No.** The picture plays to the end, silent, with no error |
| Can the player's page play sound with no click? | **Yes**, with the policy `AutoplayAllowlist` for its address and without `--mute-audio`. Both are needed |
| Is a web page in a frame then heard too? | **Yes**, although the player withholds `autoplay` from it by name |
| Can it be kept silent? | **Yes**, in three ways (section 3) |
| Is ALSA alone enough for HDMI? | **Every part is in the image**, and on the bench Pi Chromium ran the HDMI sound card. That it is heard is still open |
| Can stereo and 5.1 videos follow each other? | **Not as the player plays videos today:** one of them is silent, with no error. One shared output in the page avoids it (section 4) |
| Does Chromium find the right HDMI port? | **No.** It takes the first sound card. The image has to choose, once a screen is there (section 4) |
| Does the sound card run again after a pulled cable? | **On the same port, yes,** by itself, with a rescue in the page. On the other port, by the script's code, only after the browser's next start (section 5) |
| Is PipeWire an alternative? | **Not without giving something up:** Debian ships it as services of the user's own service manager, and the image masks that for the kiosk user on purpose (`infra/player-image/README.md` 20.7) |

## 2. How it was tested

The image's own root ran in a container with its own `kiosk-browser`, compositor, policy and supervisor, with no network and no sound device. ALSA's default output was a small plug-in that records every sample and keeps time as hardware does. Each source had its own tone (player 440 Hz, framed page 1000 to 4000 Hz), so the recording says **who** was heard. The recorder was first checked with the image's `aplay`. "Heard" below means the tone is in the recording. "Silent" means it is not, while a control run of the same page has it.

Limits: Chromium ran without its sandbox and with software drawing. Its source for this version allows the audio process to read `/usr/share/alsa` and `/etc/asound.conf` and to open `/dev/snd`; on the bench Pi it did (section 8).

| Setup | Player's video with sound | Page in a frame |
|---|---|---|
| Today's image | Refused, `NotAllowedError` | Refused |
| Only `--mute-audio` removed | Refused | Refused |
| Policy added, `--mute-audio` kept | "Plays", silent | "Plays", silent |
| Policy for another address, no mute flag | Refused | Refused |
| **Policy for the player, no mute flag** | **Heard** | **Heard**, all four ways tried |
| The same, player's video muted | Silent | **Heard** |
| The same, `web_frame: n` | **Heard** | Blocked, silent |
| Engagement score instead of the policy, no mute flag | **Heard** | Refused, silent, three runs |
| One artificial click instead of the policy, no mute flag | Refused before the click, **heard** after it | Refused, silent, three runs |

The four ways: a video with sound, Web Audio, a muted video unmuted later, and a frame inside the frame. Volume 100, 50 and 10 percent gave levels in the same proportion. Volume, mute and unmute acted within about 0.2 s without stopping the picture.

## 3. Web pages in a frame

The policy lifts Chromium's rule for the **whole page**, frames included. No `allow` attribute, `Permissions-Policy` header or player setting takes that back; the source says the same. Muting our own video does not mute the framed page.

| Way | Result | Cost |
|---|---|---|
| **A. `web_frame: n` on the image with sound** (the switch exists) | Page blocked | Web pages in a layout, on a turned screen or in a content rectangle show their fallback image. Full-screen pages still work |
| B. Accept it | Page heard | Threat row W8 gets worse; nobody can mute the page from the CMS |
| C. No policy. `kiosk-browser` writes a high "media engagement" score for the player's address into the fresh profile | Page silent, player heard, also after three reloads | The score is Chromium's internal data. If an update ignores it, our videos go silent; the page does not become loud. One protection instead of two |
| D. No policy. One artificial click on the player's page after each start of the browser, through the compositor's virtual pointer | Page silent, player heard, also after a reload | A new small program. It must click after every start (nightly, crash, watchdog), once the page has loaded; until then our videos are silent. It must miss the button "Reset this player" of a revoked player. It uses documented browser behaviour. One protection instead of two |

**Recommended: A.** C or D only when a customer needs sound and such pages on one screen; D is the sounder of the two, because it does not rest on internal data.

With A, the player shows a web item's fallback image, or the next item if it has none. That is from the code and its tests (`apps/player-web/src/core/web.ts:55`); no image with `web_frame: n` was built for this. Touch kiosk images have no web pages, so A costs them nothing.

The separate web window is not affected: its browser has its own `--mute-audio`, and its unit has no sound device (`PrivateDevices=yes`).

## 4. HDMI with ALSA only

- **In the image:** `libasound2t64`, the card file `vc4-hdmi.conf` (software volume, then the HDMI frame format, then the hardware), the kernel modules, and `dtparam=audio=on`. PulseAudio's library is there but no server, so Chromium falls back to ALSA; its log says so.
- **Access:** the kiosk user is not in the group `audio`. logind gives the user at the screen access to `/dev/snd`; an access list was seen there on the bench Pi (`docs/bench-2026-12-13-cms18-web-pages.md`, P6).
- **The port:** the Pi 5 has one sound card per port, `vc4hdmi0` and `vc4hdmi1`. ALSA's default is the first. A screen on the other port would probably be silent.
- **Proposed:** `kiosk-browser` reads which port has a screen (`/sys/class/drm/card*-HDMI-A-*/status`) and sets `ALSA_CARD` before it starts Chromium. The image's ALSA library takes a card's name from that variable.
- **It must choose only once a screen is there.** The choice holds until the browser's next start. Started with no screen on the Pi, the test's version of this script chose the first card. By its code, a screen that then appears on the second port stays silent; that was not tried. Waiting costs little: with no screen, Chromium did not load the page in the 4.5 minutes that we watched. The player's supervisor was stopped for this test. When it runs, its watchdog restarts a browser whose page does not report (`apps/player-supervisor/README.md`, "The watchdog"), so the wait has to fit that.
- **Not** Chromium's `--alsa-output-device`: with it, a video with 5.1 sound was silent. Without it, the same file was heard in stereo.
- **The HDMI output can be opened once at a time.** The container's recorder could be opened twice, so only the Pi showed this. Chromium opens one output for each form of sound and keeps it for 5 s after the last video. A 5.1 video within that time of a stereo one finds the output busy: `Device or resource busy` in the log, and the video "plays" silent. After a 5.1 video it is the stereo ones that stay silent, until there is a pause of more than 5 s or the next 5.1 video. Stereo files of 44.1 and 48 kHz do not disturb each other.
- **Agreed for that, in the player (decision 1):** all videos go through one Web Audio output (`AudioContext`). On the Pi six videos in a row, two of them 5.1, then ran without a gap and with no busy output. Tried with the test page only: not with the player, not with a broken output or a pulled cable (section 5), and not with option D. The other way is to turn all sound into stereo when a file is uploaded; that changes the media worker and every stored file.

## 5. When the output is missing or breaks

| What was simulated | What happened |
|---|---|
| The output cannot be opened, as with a screen without HDMI sound | Videos play normally, silent. **Sound did not come back** when the output worked again (watched for 33 s). By the source, it stays off until the browser restarts (03:30 each night) |
| The output fails during a video | That video stops with an error. Every later video with sound **stands still at 0.0** with no error |
| The output takes no more sound, no error | The picture stands still, and goes on when the output does |
| Any of these, with muted videos | Nothing. A muted video opens no sound output |

So a player with sound needs a rescue: when the picture stands still for about 1.5 s, or the video fails, play it again muted, stay muted for more than 5 s (12 s was tried), then try sound again. In the container this brought picture and sound back by themselves. It belongs to the player, whose session has these results.

**A pulled cable, on the bench Pi on 27 December 2026.** The test page played one 20-second stereo video after another, with that rescue (here after 6 s) and without the shared output of decision 1. Nobody listened: "the card ran" means that the kernel reported it as running.

| Step | What happened |
|---|---|
| Cable out for 0.3 s | Picture and sound card went on |
| Cable out for 97 s, same port | The running video played to its end. The next one stood still at 0.0 with no error; the later ones failed with `AUDIO_RENDERER_ERROR` (ALSA: `Unknown error 524`). Played again muted, in a new element, each of them ran |
| Cable back in the same port | At the next video with sound, 11 s later, the card ran again, with no restart of the browser |
| Cable out again, then into the other port | This time `play()` with sound was refused with `AbortError` while the cable was out. A second, muted `play()` on the same element gave no answer for two minutes, so the page stood still, also after the picture was back |
| New start of the browser on that port (the one beside the power socket) | The script chose the first card, and it ran |
| Browser started with no screen, screen back after 4.5 minutes on the first port | The page loaded when the screen came back, and the card ran at once |

So a pulled cable is closest to the second row of the first table, with the errors in other places. Unlike in the first row, the output works again without a restart of the browser. Two rules for the player follow:

- **Never wait for `play()` without a time limit.** Today's player does (`apps/player-web/src/ui/presenter.ts:878`, at `7a6a0a2b`); only the wait before it, for `canplay`, has a limit. Its videos are muted, and a muted video opens no sound output, so this matters only once it plays sound.
- **Try again in a new video element,** not in the one that failed. The new ones ran every time; the one that was used again did not.

**The kernel report** ([raspberrypi/linux 7118](https://github.com/raspberrypi/linux/issues/7118), open): on a Pi 5, HDMI sound can stop while the picture goes on, after the sound stream is stopped and started again without being closed. Chromium does exactly that at each new video less than 5 s after the last one, and after each underrun. A maintainer suspects a fault that is fixed since 12 November, and **the kernel in our image has that fix**. The listening test plays 40 videos in a row for this reason.

## 6. The smallest image change

One new build switch, `tinnox.sound`, **off by default**. Ordinary images stay as they are and keep every check they have today. Line numbers are those of `56cd9a16`.

| File | With the switch on |
|---|---|
| `kiosk-browser:259` | No `--mute-audio`; the port choice of section 4 before the start, made once a screen is there |
| `tinnox-kiosk.json`, written by `customize10-supervisor` | `AutoplayAllowlist` with exactly `http://127.0.0.1:7421` |
| Image features | `sound-1`, known to the release tool and never accepted in a release's needs, as `touch-1` |
| `postbuild10-check-variant:187-312` | The reviewed command line without the mute flag; the new policy key with exactly that value. Both refused when the switch is off |
| `postbuild20-check-supervisor:937-947` | `web-frame-1` still needs `--mute-audio`: **unchanged**. New: `sound-1` only with the switch, the policy, the port choice, no mute flag, and no `web-frame-1` |
| `inspect-image.sh:468`, `:483` | Also prints `AutoplayAllowlist` |
| `ci.sh:407` | Unchanged for ordinary images; the image with sound gets its own expected lines, as the touch image has |
| `test-guards.sh:419` ("kiosk: with sound") | Unchanged: an ordinary image without the flag must still fail |

**New planted faults:** an ordinary image with `AutoplayAllowlist`, or listing `sound-1`; an image with sound that keeps the mute flag, has `web_frame: y`, allows a second address or a pattern, lacks the port choice, or does not list `sound-1`. One case that must pass: the image with sound as built.

**What it weakens:** on an image with sound, a framed page is kept silent only because it is blocked. Today there are two reasons: the mute flag, and the autoplay rule with the permission withheld. W8 and README 20.7 and 20.8 need new words.

**No package is added.** CMS-164 takes `alsa-utils` out; nothing here needs it.

## 7. An old image, and how the new one arrives

- **An old image with a player that wants sound:** `play()` is refused with `NotAllowedError`. Today's player treats that as a failed item, so the new one must play on muted. After a visitor's touch the same image accepts `play()` and stays silent, and no page can see the mute flag. So the player must trust `sound-1`, not the browser.
- **A new image with an old player:** no difference. The player mutes every video itself.
- **Delivery:** the flag, the policy and the ports are part of the system image, which the player's own updates do not touch. Until CMS-196 is built, a device needs a new card or a reflash.

## 8. What only a real Pi can show

The listening test is ready: about 15 minutes on a test image over SSH, changes only in memory, undone by a restart. It moves into `infra/player-image` with the image change.

It is there to answer: sound on each HDMI port; volume and mute, live; 40 videos in a row, also under load; a cable pulled and put back; a screen without speakers; a framed page, silent in option C and heard in the control. Option D is an optional step. For the web window it checks the mute flag and the missing sound device, and does not ask anyone to listen.

**Measured on the bench Pi on 27 December 2026**, without anybody listening. Test image of commit `d798e1191356`, Chromium 156.0.8078.149, kernel 6.18.65, one Dell AW2723DF on the second port, which says it accepts stereo sound. "The card ran" means that the kernel reported the HDMI sound card as running.

| Step | Result |
|---|---|
| The kiosk user and the sound cards | May open both |
| A video with sound, no click, policy set | Accepted; Chromium ran the second port's card, which `ALSA_CARD` chose |
| 40 videos in a row, one minute of them under load | The picture never stood still. The card ran for all 30 stereo videos and for **none of the ten 5.1 videos** |
| 5.1 first, then stereo | The card ran for the 5.1 video, not for the stereo ones after it (section 4) |
| Framed page, option C | Refused |
| Framed page, option D, after one click | Refused; our own video was refused before the click. That it is heard after the click was not measured here |
| Framed page, control | Accepted, and the card kept running |
| Cable pulled and put back, the other port, a start with no screen | Section 5 |

**Still open, because nobody has listened yet:** whether the sound is heard and clean, and volume and mute by ear. That needs a television, or wired earphones in the monitor. **Also not tested:** a television in standby, a screen that does not accept sound, a screen that appears on the second port after the start, and a pulled cable with the one shared output of decision 1.

## 9. Decisions for Michael

1. **May the player send all videos through one shared sound output?** **Decided: yes** (Michael, 27 December 2026), with a new test of what happens when a browser refuses sound. It is built in the later player step, not now. Without it, a playlist with one 5.1 video has silent videos and no error.
2. **Is the first image with sound one without web pages in frames (option A), behind a switch that is off by default?** *Recommended: yes. Cost: one more kind of image to build and test.*
3. **May the build checks change as in section 6?** The rule "the kiosk browser is always muted" becomes "muted, unless the image is built for sound and shows no framed pages". *Recommended: yes, after the listening test and after CMS-164 is merged.*
4. **May a screen that is off or silent when the browser starts stay without sound until the nightly restart?** *Recommended: decide after the test with a television. A start with no screen did no harm on the first port (section 5); whether a television in standby looks like "no screen" is not known. If it causes silence, the browser should restart when a screen appears.*
