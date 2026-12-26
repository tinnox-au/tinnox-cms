# Installing a wayfinding touch kiosk

Date: 2026-12-23. Card: CMS-118. For the person who mounts the kiosk, and for whoever checks the work. The figures come from the design note, [wayfinding-kiosk-design.md](wayfinding-kiosk-design.md); the section is named where it helps.

**Do not install one yet.** No kiosk has been mounted by this page, and no TINNOX device has been used with a touch panel. The device image for a kiosk at a site comes after the test on a real panel (step 4.5 of [wayfinding-plan.md](wayfinding-plan.md)), and the first site is the pilot (step 4.8). A line marked **[not proven]** is worked out or read, and nobody has seen it on a kiosk.

## 1. What you need

- The panel, the TINNOX player (a Raspberry Pi 5 with its card), its power supply, and the cables between them: HDMI for the picture, USB for the touch.
- **Never a computer or tablet with the map open in Chrome.** That is for a demonstration with one of us beside it: nothing on it stops a visitor from leaving the page.
- An enclosure that locks (section 4).
- A tape measure, a phone, a chair or a wheelchair.
- **A plain USB mouse with a cable.** You need it only to pair the kiosk again (section 6). Leave one with whoever looks after the site.
- Someone who can sign in to the portal and pair a screen.

**The panel's size.** The panel is 16:9. The smallest supported is **15.6 inches upright** (portrait) or **21.5 inches in landscape**. A 15.6 inch panel in landscape is not supported. Take one of 1920 × 1080 pixels or more: at 1280 × 720 in landscape, 26.4 to 28.0 inches takes no touch.

## 2. The height

Measure from the finished floor to **the lower edge of the picture**, not of the frame.

| The panel, as it hangs | Lower edge above the floor |
|---|---|
| 350 mm tall or more | **800 mm** |
| Upright, 350 mm to under 385 mm tall | **830 mm** |
| Less than 350 mm tall | **850 mm** |

| For example | How tall it is | Mount it at |
|---|---|---|
| 15.6 inches, portrait | 345 mm | 850 mm |
| 16 inches, portrait | 354 mm | 830 mm |
| 17.3 inches, portrait | 383 mm | 830 mm |
| 21.5 inches, landscape | 268 mm | 850 mm |
| 24 inches, landscape | 299 mm | 850 mm |
| 32 inches, portrait | 708 mm | 800 mm |

- **Why it matters.** Everything a visitor touches is in the lowest 400 mm of the picture, so that a person in a wheelchair can reach it. The kiosk cannot see how it hangs. Mounted higher, to be read from across a hall, it puts its controls out of reach, and nothing on the screen says so.
- **Why 830 mm for an upright panel of 350 mm to under 385 mm** (a 16:9 panel from 15.9 to 17.3 inches). On a taller panel the page lifts its controls 45 mm off the lower edge. On this one it cannot lift them that far: the map above them needs its room. Hung 30 mm higher, the top row of keys starts 899 mm above the floor or higher, and "Done" ends at 1,101 mm or lower. The same panel in landscape is not in this row: it hangs by the other two.
- **No kiosk that stands on the floor with its panel starting lower.** It is not supported yet.
- That these heights work from a chair is **[not proven]**. The pilot measures it. No Australian Standard was read for them, so do not tell a customer that the kiosk meets one.

## 3. The floor, the approach and the light

- **Clear floor.** A wheelchair must be able to come up **beside the panel or under it**. Keep bins, plants, seats, ropes and door swings out of that space. This page gives no size for it, because the design note has none: ask whoever answers for access at the site, and write down what they say.
- **A panel flat on a wall** is reached from the side: leave room to come alongside and to turn. **A tilted panel** needs room for knees under it.
- **No shelf, ledge or barrier in front.** A person who has to lean over something reaches less far. How much less was not confirmed.
- **Glare.** Stand and sit in front of the panel when the light is at its worst: sun through a door or window, lamps above. If the map, the small names on it or the code cannot be read, move the panel or turn it away from the light. No figure exists for this. **[not proven]**
- **Beside the kiosk,** put the printed sheet with the map's code: in the portal, open the map's link and choose **Print sheet**. It serves people who will not or cannot touch the screen, and everybody when the kiosk is off.

## 4. The enclosure

The software keeps a visitor at the glass inside the map. **It does not protect the device from someone who can reach its sockets, its card or its power.** The lock does that.

- **Inside the locked enclosure:** every USB and network socket, the HDMI cable, the memory card, the power supply and its plug, and the power button. The panel's own sockets and buttons too, if it has any.
- **The socket for the mouse is inside as well.** You must be able to reach it with the enclosure open, with the picture in view.
- No cable may be pulled out from outside. Check behind and under the panel with your hand.
- **Nothing left plugged in:** no mouse, keyboard, USB stick or receiver for a wireless mouse. A mouse on the kiosk works as a finger does.
- **Heat.** The player needs air. How warm it gets in an enclosure has not been measured. **[not proven]**
- Write down who holds the key.

**When the device is prepared,** and not at the site: its start-up settings must not offer to load another system from the network (`infra/player-image/README.md`, the end of section 14.8). The image does not set this. Ask whoever prepared the card whether it was done.

## 5. Set it up and check it

1. Prepare the card and its setup file (`infra/player-image/README.md`, sections 12.4 and 18). Use the kiosk's image for a site. **Never a card marked as a test:** it can be signed in to over the network.
2. Connect HDMI and touch. Power on. A pairing code appears. **On an upright panel this page lies on its side:** the player learns how the screen hangs only with its first content. That is not a fault. Read it with your head turned; do not turn the panel.
3. **Pair it with no visitor watching, and do not leave while a pairing code is on the screen.** Anyone who reads it and may pair screens in any organisation could take the kiosk. Pair it at once: in the portal, open the screen, **Pairing**, type the code, **Pair player**.
4. **An upright panel only:** in the portal, on the screen's **Canvas** tab, make the canvas taller than it is wide (1080 × 1920 on a panel of 1920 × 1080) and set **Rotation** to "90° clockwise" or "90° counter-clockwise". Then push the content: the change reaches the screen only with a push. If the map stands on its head, choose the other one and push again.
5. In the portal, the Wayfinding app needs touch switched on and **the panel's size**: measure the picture from corner to corner, without the frame. A wrong size makes everything too small or too large.
6. The map must be alone on the screen, or alone in a zone at the bottom of it. Anywhere else it takes no touch.
7. The map must say **"Touch to find your way"**. Touch it: the search opens. If the words are missing or nothing happens, check the USB cable first, then steps 5 and 6. If the map answers somewhere else than under your finger, stop: this panel needs work by TINNOX.

**Then check, and write down:**

| # | Check | What it must be |
|---|---|---|
| 1 | The lower edge of the picture above the floor | 800 mm, 830 mm or 850 mm (section 2) |
| 2 | **One letter key, measured on the glass** with the tape, side to side and top to bottom | **At least 15 mm each way.** Less means that the size in the portal is wrong, or the panel is not supported. Do not open the kiosk |
| 3 | The highest control above the floor | Not above 1,200 mm |
| 4 | From a chair or wheelchair: touch every control, on the search and on a route | All reached |
| 5 | Find a place, then scan the code with your phone | The phone shows the same route |
| 6 | Walk away without pressing "Done" | With the idle time at 60 seconds: a warning after 60 seconds, the first screen again after 80 |
| 7 | "You are here", and the direction of the map | Right for a person who stands in front |
| 8 | The enclosure | Locked, nothing in reach, no mouse left inside |
| 9 | "Touch to find your way" shows on the map, and one touch opens the search | Both. **Nobody is told when a kiosk takes no touch:** the portal does not say it, and the map goes on showing. Check it again after any change of panel, card or content |

## 6. Pairing it again

**When you need this:** the screen says **"This player was unregistered"**. That happens after someone revokes the player or deletes the screen in the portal. A visitor can do nothing there: the button does not answer a finger, on purpose. **[not proven]** on a kiosk.

1. Have the portal ready first: the screen this kiosk belongs to, on **Pairing**. If that screen was deleted, add a new one and give it its content first.
2. Open the enclosure. Plug in the USB mouse. Use a plain one with a cable: the kiosk shuts off every device that has keys, and some mice and wireless receivers count as one.
3. **On an upright panel this page lies on its side, and the mouse goes with the page, not with you.** Its "up" is up for somebody who reads the words the right way round, so for you it goes sideways. Turn your head until the words are upright and move the mouse as they stand.
4. **The kiosk draws no pointer, so you will not see the mouse move.** Move it slowly towards **"Reset this player"**. The button's background lights up a little when the mouse is on it. If you lose it, push the mouse to a corner of the screen and start again from there. **[not proven]**: nobody has done this on a kiosk.
5. Press the left button once. The button now says **"Press again to reset this player"**.
6. Wait one second, then press a second time, within ten seconds of the first. A quick double-click counts as one press.
7. A pairing code appears. With no visitor watching, type it in the portal at once. Stay in front of the screen until the map shows.
8. **Take the mouse out.** Lock the enclosure.

If the button does not answer the mouse, try another mouse. If that fails, the card must be written again.

## 7. A kiosk that was taken out of the portal

- **It does not go dark by itself.** Connected, the next time it reports it shows "This player was unregistered" and removes its content. Not connected, it keeps showing the old map until it can next reach the server.
- **It is not coming back:** switch it off and take the player out of the enclosure the same day. An old map sends people the wrong way.
- **It is coming back:** pair it again (section 6), or switch it off until you can.
- **The player goes to another customer, or away for good:** write its card again first (`infra/player-image/README.md`, section 3). That wipes the pairing and the content. A card that cannot be written again is destroyed.
- Take away the printed sheet if the map is no longer published.

## 8. What to tell the customer

- **The kiosk does not speak.** A person who cannot see the screen cannot use it: nothing tells them that it is there, and a code on glass cannot be found by touch. They can use the map only if they already have its link, for example from the customer's website, on a phone with their own screen reader.
- **Do not say that the kiosk meets AS EN 301 549** or any other access standard. It does not meet the part that asks for a way to use it without sight. A transport or government buyer may refuse it. _A lawyer has not yet read this._
- **It keeps nothing of what a visitor looks for.** What a person types or chooses is cleared when they press "Done", and otherwise shortly after they walk away. _A lawyer has not yet read this._
- **After a power cut** it should come back by itself. **[not proven]**: on the bench, a player once stayed off until its button was pressed. If it stays dark, open the enclosure and press the player's power button once, briefly. So somebody at the site needs the key.
- **Around 03:30 each night** the screen is dark for a few seconds. That is the nightly restart.

## 9. What nobody has proven yet

| What | Where it is found out |
|---|---|
| Touch reaches the map at all, on which panels | Step 4.5 |
| No gesture leaves the map | Step 4.5, and the pilot |
| The heights of section 2, from a chair | Step 4.5, line 35; the pilot |
| The key's size on the glass | Step 4.5, line 35; section 5, check 2 |
| Pairing again with a mouse nobody can see | Step 4.5, line 33 |
| How far away a phone reads the code | Step 4.5, line 36; the pilot |
| Glare, and heat in an enclosure | The pilot |
| It starts by itself when the power comes back | The Linux player's test T2 (`docs/linux-player-build-plan.md`), still open |
