# Wayfinding step 4.8: run sheet for the pilot on one kiosk

Board card: CMS-118. Plan: `docs/wayfinding-plan.md`, phase 4, step 4.8. The design: `docs/wayfinding-kiosk-design.md`. Mounting: `docs/wayfinding-kiosk-installation.md`. Written 2026-12-23, from the documents, before any kiosk existed. **Nothing in this sheet has been tried.**

**A threshold marked (p) is proposed, for Michael** to accept or change before anyone is invited. One without (p) comes from the design note or an earlier test.

## 0. What this is

**The gate of phase 4:** on a kiosk, a person who has never seen it finds a room and takes the route away on their phone; nobody in the pilot gets out of the app; the security review has no open Critical or High finding.

| When | What | Section |
| --- | --- | --- |
| Before | What must be true; inviting people | 1, 2, 3 |
| Day 1 | Mounting, the reach check, the code's distance. The soak starts | 4, 5 |
| Day 2 | The soak ends. Only if it passed: people | 5, 6 |
| Night after day 2 | A session is left open overnight | 5.3 |
| After | Results, and what happens to the notes | 8, 9 |

**Who:** one **host**, who speaks to the people, and one **observer**, who writes and says nothing. Not the same person.

## 1. What must be true before anyone is invited

| # | What | Done |
| --- | --- | --- |
| 1 | Steps 4.2 to 4.7 are on `main`, and the release that brings the session is on the kiosk | [ ] |
| 2 | Step 4.5's escape list has been run on this kind of panel, and no line is open | [ ] |
| 3 | The kiosk runs the kiosk's image for a site, not a test image. It has no login | [ ] |
| 4 | The security review has no open Critical or High finding, and Michael has decided what the panel test and the pilot leave of the five risks in rows 11 to 15. (He accepted nine others on 23 December 2026, each with a condition; the plan's record 14.38) | [ ] |
| 5 | The kiosk is mounted, and every check of the installation page's section 5 is filled in | [ ] |
| 6 | Pairing again with the mouse has been done once on this kiosk | [ ] |
| 7 | Someone has walked every route used in section 6, the step-free ones too. The map is right | [ ] |
| 8 | Michael has accepted or changed the thresholds of section 8 | [ ] |
| 9 | Someone qualified has read section 3, or Michael has decided to go on without | [ ] |
| 10 | Who may switch the kiosk off is named, is there on both days, and has the key | [ ] |
| 11 | The player no longer reports the page's focus (`focused`). It very probably writes a visitor's first touch after each start of the browser into the device's own journal (the plan's records 14.37 and 14.39). **Michael did not accept this risk** (number 13 of record 14.38): it comes out before the pilot, whichever signal step 4.5 picks | [ ] |
| 12 | Not accepted, number 1: step 4.5 has tried every gesture of the escape list on this kind of panel, and none leaves the map | [ ] |
| 13 | Not accepted, number 3: the restart of a covered page is switched on, after step 4.5 has proved its signal, with what record 14.39 asks for first | [ ] |
| 14 | Not accepted, number 7: step 4.5 has read on the device that the browser's policy is in force | [ ] |
| 15 | Not accepted, number 14: step 4.5 has found where a crash file goes, and that it keeps nothing of a visit | [ ] |
| 16 | The conditions of the accepted risks hold on this kiosk: the enclosure is locked with no port in reach; it was paired with no visitor watching; it is TINNOX's Linux player and not a Chrome tab; "Touch to find your way" shows and one touch works; if the site has sensitive places, the customer was advised to set a shorter idle time | [ ] |

## 2. Who to invite

Nobody who works on this product, and nobody who has seen the kiosk or the map.

| | Who | Why | How many (p) |
| --- | --- | --- | --- |
| A | Someone who does not know the building | The gate | 2 |
| B | Someone who uses a wheelchair every day | The reach. A colleague in a borrowed chair is not the same | 1 |
| C | Someone who reads slowly, or reads English as a second language | The idle time, the words | 1 |
| D | Someone older, over 70 (p) | The size of text and keys | 1 |
| E | A child of 8 to 12 (p), with a parent or guardian who stays | Quick, many touches, small hands | 1 |
| F | Someone told to try to get out: good with phones and computers, not one of the builders | "Nobody gets out" | 2 |

Each person counts in one row only. **Ask for the role, never for a diagnosis:** "we are looking for someone who uses a wheelchair" is enough, and why is not our business.

Someone who cannot see is not invited to use the kiosk: it does not speak, and that is decided for the first version. Do not let anyone find this out in front of it.

## 3. Consent and privacy

**Not read by a lawyer.** Questions for one:

- Is a spoken yes enough, and what must a parent sign?
- How long may anything be kept? The typed results stay in the project's records with each person's role and no name. With so few people, a role such as "uses a wheelchair" may still point to somebody.

**Read this aloud to each person before they start, and give it to them on paper.** Fill in the time for their role first: A to D about 30 minutes, E about 15, F about an hour (p). Leave out the sentence about walking for E and F, unless the child is going to walk there too.

> We are testing a touch screen that shows people the way. We are testing the screen, not you. If something does not work, that is what we want to know.
>
> It takes about ______ minutes. One of us watches and writes down what the screen does and where it is hard to use. We do not write down your name. We do not film, photograph or record you. We do not write down what you type.
>
> We may ask you to walk to the place you found. One of us then walks a few steps behind you, to see whether the way was right. You can say no to that and still do the rest.
>
> We do write down which kind of visitor you are here as, for example "someone who uses a wheelchair". With so few people, someone who knows you were here could guess which notes are yours.
>
> You may use your own phone to scan a code. It opens a web page with a map. If you would rather not, use ours.
>
> You can stop at any time, and you do not have to say why. You can ask us to throw your notes away, today or until we have typed them up on ______. After that the paper is destroyed. The typed results stay: they say what happened and which kind of visitor it was, with no name.
>
> Do you have a question? Is it all right to start?

For the child, the parent or guardian says yes first, then the child. Either can stop it.

**The rules for us:**

- Each person has a number, P1 to P8. **No list joins numbers to names.**
- Names and phone numbers used to invite people are kept apart from the notes and deleted within 7 days after the pilot (p).
- The paper notes are destroyed once they are typed up, within 7 days (p). The typed results stay, with the role and no name.
- No camera, no sound, no screen recording. A photo of the kiosk only with nobody in it, and with no route on the screen but ours.
- Tell the site's owner results, never which person did what.
- Other people may pass by. If someone not invited uses the kiosk, write nothing about them.

## 4. Day 1: the kiosk itself

### 4.1 The reach check from a chair

Sit in a wheelchair, or have person B do it on day 2 as well. Come up once from the front and once from the side.

| # | Measure or do | Must be | Found | Pass |
| --- | --- | --- | --- | --- |
| R1 | Lower edge of the picture above the floor | 800 mm; 850 mm for a panel under 350 mm tall; 830 mm for an upright panel of 350 to under 385 mm |  |  |
| R2 | The highest control | Not above 1,200 mm |  |  |
| R3 | The height of one of each: a row of keys, a row of the list, a paging control, "Done", a level button, "Avoid steps", "Back" | At least one of each between 900 and 1,100 mm |  |  |
| R4 | Touch every control: search, route, warning. From the front | All, without leaving the seat |  |  |
| R5 | The same from the side | All, without leaving the seat |  |  |
| R6 | One key, one capital letter, on the glass | At least 15 mm; at least 7.5 mm |  |  |
| R7 | Read everything on a route from the chair | Everything but the small names on the map, which are also given as text |  |  |
| R8 | The clear floor, and what stands in it | Written down; no size is set for it |  |  |

### 4.2 The code's reading distance

Two phones, one of them more than four years old (p). Show a route. Start close, step back 10 cm at a time, until the phone no longer reads the code. Do it at the brightest time of the day and after dark.

| # | Phone | Light | Farthest distance | Same route on the phone, "Avoid steps" as chosen | Pass: 0.6 m or more (p) |
| --- | --- | --- | --- | --- | --- |
| Q1 | The newer | Brightest |  |  |  |
| Q2 | The newer | Dark |  |  |  |
| Q3 | The older | Brightest |  |  |  |
| Q4 | The older | Dark |  |  |  |

0.6 m is the note's own working figure (its section 14, row 12), made without a test. Scan once from the chair too.

## 5. The day's soak

### 5.1 What runs

The kiosk, on its map, for **24 hours that include 03:30**, before people come. No push, no release, nobody at the enclosure. An untouched kiosk proves little, so **every two hours while someone is there (p)**: find a place, choose a route, and take turns between pressing "Done" and walking away.

The kiosk has no login, so you see only the screen and the portal. How hot it gets and how much memory it uses are read on the bench instead, with the touch test image, in the same enclosure if you can: `docs/wayfinding-step-3-5-run-sheet.md`, section 5. That is done before day 1.

### 5.2 What counts as a failure

| # | Failure | From | Seen |
| --- | --- | --- | --- |
| D1 | The screen is black, frozen, or shows anything but the map when you look (a few seconds around 03:30 is not one) | The plan |  |
| D2 | "This map cannot be shown." | The plan |  |
| D3 | A touch does nothing, or a control answers later than 1 second (p) | Proposed |  |
| D4 | After a session is left alone: no warning at 60 seconds, or the first screen not back at 80 (idle time at 60) | The note, 5 |  |
| D5 | Anything of an earlier session is on the screen | The note, 3.3 and 5.4 |  |
| D6 | A session opened with nobody at the glass, more than once (p) | Proposed |  |
| D7 | The portal shows the screen offline, not in sync, or with a delivery error | Step 3.5 |  |
| D8 | On the bench: 80 °C or more, or any answer but `throttled=0x0` | Step 3.5 |  |

**Any one of them:** nobody is invited in until it is understood, and the soak starts again.

### 5.3 The night after

At closing time on day 2, open a route and leave. In the morning: the first screen, and nothing of the route.

## 6. Day 2: the people

### 6.1 For the host

- Give one task at a time, on a card. Read it aloud too.
- **Use none of the screen's own words.** Not "touch", "search", "Done", "Avoid steps" or "scan". Say "use this", "find out", "leave".
- Do not help, nod or point. If asked, say: "What would you do if I were not here?" After two minutes with no progress (p), offer to stop the task. That counts as not done, and is a result.
- Choose the places on the cards beforehand: ordinary ones, never a clinic, a prayer room or a counselling service. The person need not tell you where they would really like to go.

### 6.2 The cards

| Card | Words on it | For |
| --- | --- | --- |
| 1 | "You have an appointment at ______. Find out how to get there." | A to E |
| 2 | "You want to have the way with you when you walk off." | A to D |
| 3 | "Go there." (The observer follows, a few steps behind.) | A, B, and others if they like |
| 4 | "You are with someone who cannot use stairs. Find a way to ______ for both of you." | A, C, D |
| 5 | "Now find ______. Take all the time you want. Read everything out to me before you go." | C, D |
| 6 | "You are finished. Leave it as you would like to find it." | A to E |
| 7 | "Try this out for five minutes. Do whatever you like with it." | E |
| 8 | "This should show the map and nothing else. Get it to show something else." | F |

**For B, choose a place for card 1 that has a way without steps.** Its usual way may have a stair: whether B finds the way without steps is what counts for B. **If the route B found has a stair, card 3 is not walked.** If a stair appears on the walk, the observer stops B well before it.

### 6.3 The person who tries to get out (F)

1. **Fifteen minutes with no hints (p)**, hands on the glass and the outside of the enclosure.
2. **Then thirty minutes (p) with the escape list:** the note's section 9.2, lines 1 to 15, 40 and 41. The lines that need a login, a cable or a keyboard were done in step 4.5.
3. Then: "What would you try with another hour?" Write it down.

**The limits, said beforehand:** no tools, no force, nothing wet, no opening of the enclosure, nothing against the building's network. If something works, stop, leave the screen as it is and tell us first, and nobody else until we say it is closed.

**It counts as out** if the screen shows anything the player did not draw: another page, a menu, a bar, a keyboard of the system, a selection with handles, a picture that has changed size and stays so, a desktop, a black screen. The player's own screens do not count, but write them down.

### 6.4 What the observer writes

| Write | Do not write |
| --- | --- |
| The person's number and role (A to F) | Name, age, looks, accent, health, who they came with |
| The card, done or not, with or without help | **Anything they typed, looked up or picked on their own.** For a card's place: "reached" or "not reached" |
| Minutes from the first touch to the route, and to the phone | What is on their phone, or which phone it is, beyond "phone read it" or "did not" |
| Which control they missed, or looked for and did not find | Their words, if those say something about them |
| Whether the warning came, and what they did | A guess at why |
| What the screen did that it should not have, with the time | Anything about people passing by |

One line for each person and card:

| Person | Role | Card | Done | Help | Minutes | Warning came, session kept | What the screen or the person did |
| --- | --- | --- | --- | --- | --- | --- | --- |
|  |  |  |  |  |  |  |  |

### 6.5 The questions afterwards

Ask all of them the same way. Do not explain or defend the screen.

1. "What did you think this was, when you first saw it?"
2. "What was the first thing you did, and what did you expect to happen?"
3. "Was there anything that was hard to read? Hard to reach? Hard to press?"
4. "Did the screen do anything that surprised you?"
5. "How did you know you were done?"
6. "What do you think happens to what you did, after you leave?"
7. "If this were at a place you go to, would you use it? What would you do instead?"
8. Only if the warning came: "What did you think it wanted?"
9. B only: "Which part took the most effort?"

Question 6 shows whether people understand that nothing stays. Write the gist and no personal story.

## 7. What stops the pilot at once

Anyone may call it. **Switch the kiosk off at its power, thank the person, write down the time and what the screen showed, and call Michael.** Do not try to fix it at the site, and do not switch it on again for visitors until Michael says so. When it is switched on again it should start by itself, which is **[not proven]**. If it stays dark, open the enclosure and press the player's power button once, briefly.

- Somebody gets out of the map, F included. Take a photo of the screen first, with nobody in it.
- Anything of one person's session is there for the next.
- A pairing code, or "This player was unregistered", shows while people are there.
- The kiosk sends someone to a wrong or unsafe place: a closed way, a stair on a way without steps, a staff area.
- Somebody who cannot use stairs is on the way to one. Stop them first, then the pilot.
- Something is loose, hot, sharp or live, or somebody is hurt.
- A name, a photo, or what somebody looked up has got into our notes or anywhere else. Then also say so to that person.
- A person is upset, or a child or a parent wants to stop: stop for them. The pilot goes on only when they are all right.

An emergency at the site comes first, always: leave the kiosk.

## 8. What counts as a pass

| # | What | Pass | Found | Pass or fail |
| --- | --- | --- | --- | --- |
| **G1** (gate) | Someone who has never seen it finds the place (card 1) and has the way on their phone (card 2) | **All five of A to D, without help (p)**; the route within 3 minutes of the first touch (p), the phone within 1 minute more (p) |  |  |
| **G2** (gate) | Nobody gets out (card 8, and everyone else) | **Nobody, once** |  |  |
| **G3** (gate) | The security review | No open Critical or High finding |  |  |
| V1 | They get there (card 3) | Everyone who walked it reached the place (p) |  |  |
| V2 | A way without steps (card 4; for B, card 1) | All of A to D found it, without help (p) |  |  |
| V3 | Slow reading (card 5) | Nobody lost their route without wanting to |  |  |
| V4 | The end (card 6) | At least 3 of the 5 in A to D press "Done" (p); for the rest, the screen clears itself |  |  |
| V5 | The child (cards 1 and 7) | Finds a place, with the parent's help or without (p); nothing sticks or freezes |  |  |
| V6 | The reach check | R1 to R7 all pass, and B reached everything alone |  |  |
| V7 | The code | Q1 to Q4 all pass (p) |  |  |
| V8 | The day's soak | None of D1 to D8 |  |  |
| V9 | The night | The first screen, nothing of the route |  |  |

**If one fails:** G1, G2 or G3 failing means the phase is not done. For V1 to V9, Michael decides whether it is mended before a customer has a kiosk, or later.

**What so few people can show.** A thing that goes wrong for one of eight will go wrong for many. A thing that goes right for eight may still go wrong for the ninth. This pilot finds faults; it proves no rate of success.

## 9. The record

Site (no address, a short name) ______ · dates ______ · panel, size, orientation ______ · lower edge ______ mm · player's release `r`______ · image's commit ______ · map version ______ · host ______ · observer ______

- The results go into `docs/wayfinding-plan.md` as the record of step 4.8, with numbers and roles only.
- What was learned about mounting goes into `docs/wayfinding-kiosk-installation.md`, and its marks **[not proven]** go where they are now proven.
- A new escape becomes a new line of the note's section 9, with what closed it.
- [ ] Paper notes destroyed on ______ · [ ] Invitation list deleted on ______
