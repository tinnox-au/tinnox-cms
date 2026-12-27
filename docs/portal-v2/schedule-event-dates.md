# Dates on schedule events, and manifest version 8 (CMS-199)

Status: agreed by Michael on 26 December 2026 (section 9), after four separate reviews of the first draft and two judges of the second. Steps 1 and 2 of section 8, the base and the dates, are built; the Linux player's two steps are not yet.

An event of a schedule repeats every week for ever. This gives it an optional first day and an optional last day. Outside them the event does not apply: the next event in priority order plays, or the default playlist, also on a screen that is offline. An event without dates behaves exactly as before, byte for byte in the manifest.

## 1. The rule

An event gets `startDate` and `endDate`, each a local day (`YYYY-MM-DD`) or null. Both days are included. They are read in each screen's site time zone, as the times are.

| Case | What happens |
|---|---|
| Only a first day | Applies from that day on, for ever |
| Only a last day | Applies from now up to and including that day |
| Neither | As before |
| The same day twice | One day |
| Last day before the first | Refused by the contract, the database and the portal |
| Past midnight (22:00 to 02:00) | The dates name the day a run **starts**, as `days` already does. With last day 31 December it still ends at 02:00 on 1 January. With first day 1 January it does not play in the early hours of 1 January |
| Several days in a row | One run on each chosen day, not one unbroken span. "Closed from 24 December 18:00 to 2 January 09:00" is three events |
| No chosen weekday between the dates | The editor refuses it, because it is always a slip. The contract and the database accept it: such an event covers no minute and harms nothing |
| Daylight saving | Only the local date is compared, and "the day before" is calendar arithmetic on that date, so a 23 or 25 hour day changes nothing. The known limits of the repeated and the skipped hour stay (SH-27): a one-day event wholly inside the skipped hour never plays in that zone |
| A clock more than five minutes behind the publication, or an unknown zone | The default playlist plays, as for every event today |
| Any other wrong clock | It is believed, as today (SH-28). New with dates: a Linux screen with no clock battery that restarts without a network starts at the last time it saw, so an event that is over can play again until the network is back |
| Next year | The dates have a year and count once. There is no yearly repeat; to use an event again, change its dates |

**The last run** of an event with a last day is the one that starts on the last chosen weekday on or before that day. The editor says it in words, and the "Ended" mark (section 7) begins when it is over.

**Considered for "past midnight": cutting by the calendar day.** Then 22:00 to 02:00 with last day 31 December stops at midnight on New Year's Eve. Rejected: it cuts the last night in half, and it disagrees with `days`.

**One shared rule.** `eventCovers` in `packages/contracts/src/schedule.ts` is the one place that works out what plays now, and stays so. An event of manifest versions 4 to 7 has no dates and is read as having none. A reviewer compared the rule minute by minute with an independent model: 498 million minutes, six zones, no difference.

## 2. How the dates reach a screen

| Option | For | Against |
|---|---|---|
| **A. New fields in manifest version 8** (chosen) | The screen decides by itself, so it works offline; one rule; works for every kind of item | Players must be updated first: a browser screen is reloaded, the Linux player needs two releases |
| B. Turn the dates into the availability window that files and web pages already have | Works on today's players | Apps and maps have no window, so it fails for them; two ways to say one thing |
| C. The server leaves the event out and publishes again at each edge | No player change | A screen that is offline over the edge plays the wrong thing; publications nobody asked for |

## 3. Version 8

Version 8 is version 7 (every item kind; flat, with a schedule, or with zones) with two changes:

1. Every event of `schedule` carries `startDate` and `endDate`, always present, null when not set. The order is checked.
2. Its app item takes the app types and settings of today (`AppContentSchema`). This is the place for the new text app settings of CMS-200: `textSize`, `textWeight` and `textAlign`, each optional and absent when not chosen (`docs/player-protocol-v1.md` section 5).

**The older app items are frozen first.** Until now version 7 used the live app item, and versions 3 to 6 the live text settings, so a new text setting would have reached all of them, and a player would have called the document malformed. Step 1 gives version 7 an app item of its own, with today's seven types, and versions 3 to 7 a frozen copy of the text settings. The settings of the other app types stay shared: a change to one of them still changes every version.

Version 8 is complete with those three settings, CMS-200's last part: anything more is version 9. Until then it could only gain optional fields that are absent when not used: a stored text app and a stored version 8 publication must both stay readable.

**When the server writes it.** Only when a publication needs it: when an event in the schedule block it publishes has a date, or a text app in it uses a new setting. Everything else keeps the version it gets today. A schedule whose events all name its default playlist is still sent as that playlist, without a schedule block, dates or not.

**Layouts in schedules are not in it.** On 21 December 2026 Michael gave dated events and layouts in schedules the same version, the one after 7. On 26 December 2026 Michael split them: layouts in schedules have no design yet, and waiting for one would hold up the dates. Nothing in version 8 is in their way. One later version, 9, can bring them together with a yearly repeat, if that is wanted; it needs two more Linux releases.

**An older player** reports `manifest_unsupported_version` and keeps its last content, or its waiting slate when it has none, as with every new version. The screen's Overview tab already says that the player is too old and what to do. If such a screen is held in the meantime (licences), its last content is the holding slate, and it stays there after the hold until it can read the publication or something it can read is pushed.

**An ended event still travels.** The planner never looks at the clock; if it did, a screen would show "changes to push" by itself when a date passed. So until somebody removes an ended event and pushes, its files stay on the screen, they count towards the 200 items, and its playlist is still checked at every push: an empty one blocks the whole schedule. The same rule has a good side: the files of a coming event are on the screen before its first day.

## 4. Players and releases

`main` carries player number 0.12.0. It was signed for the Linux device once, as a rehearsal on 26 December 2026, and is not published yet (CMS-79); that build takes version 7 at most. The browser page of `main` takes version 8 from the first pull request on under the same number.

| Player | Version 8 |
|---|---|
| A browser screen (Chrome tab) | Reads, stores and shows it from the first pull request on, once its page is reloaded |
| The Linux device, **reading release** | Still refuses it as unsupported. Its supervisor reads stored-state level 4 and writes level 3 |
| The Linux device, **writing release** | Stores and shows it. Merged only after the reading release was built from `main` |

**The Linux player comes last**, in a small step of its own, when both parts (the dates and CMS-200's text settings) are on `main`. `docs/linux-player-update-design.md` 7.3 asks for two releases for a new stored format. A Linux release cut between the two parts would read one half of level 4, and the text settings would then need level 5 and one release more. With this order a Linux release can be cut from `main` at any time.

**A browser screen has no such rule:** it stores what it parses. A page opened before CMS-200's last part is deployed refuses a new text setting as malformed, and keeps its content, until it is reloaded. The Overview tab then shows the error without the advice to reload, which it gives only for an unsupported version. So the checklist says it: after CMS-200's last part is deployed, reload every browser screen before anybody styles a text app. That was accepted for `touch` in version 7. It can only happen on the test site: production is not live, and the setting of section 6 holds version 8 back there (`docs/security/operations-and-release-checklist.md` section 7.5).

The two releases take the next free numbers. The branch for copied players (`docs/licence-copied-players-design.md`), not merged yet, already uses 0.13.0 and migration 0036, so the numbers here may move by one.

Considered:

- **Both players from the first pull request on**, as the task was first written. One step less, but no Linux release could be cut until CMS-200 is finished.
- **Both players last**, as versions 6 and 7 were added. Then no screen, not even one on the test site, shows a date until CMS-200 is finished.

## 5. Database

**0036, first pull request.** `publication_manifest_shape` accepts `schemaVersion` 8. Nothing else. DROP and ADD CONSTRAINT, as 0030 did: ACCESS EXCLUSIVE on `publication` until commit, each row read once, no rewrite, no grant.

**0037, second pull request.** `schedule_event` gets two nullable dates with no default, and two CHECKs, in one statement:

```sql
ALTER TABLE public.schedule_event
  ADD COLUMN start_date date,
  ADD COLUMN end_date date,
  ADD CONSTRAINT schedule_event_dates_order CHECK (start_date <= end_date),
  ADD CONSTRAINT schedule_event_dates_year CHECK (
    start_date BETWEEN '1000-01-01' AND '9999-12-31'
    AND end_date BETWEEN '1000-01-01' AND '9999-12-31'
  );
```

A NULL passes both, as meant: it is no limit. The second check judges each column by itself, so it refuses a wrong year or `infinity` beside a NULL too; its bounds are the contract's (`LocalDateSchema`). ACCESS EXCLUSIVE on `schedule_event` until commit, each row read once by the checks, no rewrite, no index. Reads and saves of schedules, the push plan, pushes and the delete of a playlist wait for that moment. No grant: `tinnox_app` has SELECT, INSERT and DELETE on the whole table and no UPDATE (0009), and the tenant policy is per row.

**Considered: one migration with both, in the first pull request.** One file less, but the first pull request would add columns that nothing reads or writes, and a change of mind in the second would need a third migration.

**Order, and the way back.** Migrate, then start the new API, as every release does. A release cannot go back to an older commit once a migration has run; the way back is the setting of section 6 and a new commit. Two things such a commit must keep:

- It must read all of version 8 while a publication of version 8 is on any screen. Otherwise the API cannot parse it, and a page that reloads loses its content.
- It must know the dates while any event has one. Otherwise the next push sends a dated event as a weekly one, and a save of its schedule deletes the dates.

## 6. The environment setting

`MANIFEST_V8_ENABLED`, `true` or `false`, off by default, for everything that needs version 8: the dates and CMS-200's text settings. It works as `DIRECTORY_APPS_ENABLED` does, which Michael chose on 22 December 2026 for the same problem. It is a release switch, not a security control.

- **Off:** the portal offers no dates on a schedule that has none; one that has some still shows the fields, so they can be cleared. A save that holds a date is refused when the stored schedule holds none, and so is a new schedule with a date; each date is named (`events.2.startDate`). A schedule that already holds dates is saved as before. The push plan and push refuse a schedule whose publication needs version 8 because of a date, with one reason for each such event, which names it (`schedule_dates_not_enabled`); this is judged first, so it is then the only kind of reason. A direct publish carries no schedule; CMS-200 has its own refusal for a text app, there too (`text_look_not_enabled`), and the same rule for a save: a text app without a new setting cannot be given one, and one that has some may keep, change or lose them.
- **On:** on the test site from the second pull request on, for its browser screens, which are reloaded once more after CMS-200's last part (section 4). In production once every screen that is to show a dated schedule can: the page of a browser screen was reloaded after the release that completes version 8, and a Linux device runs the writing release. TINNOX turns it on for each environment, by the steps in the operations checklist, which also covers a device that is paired later. A screen that was missed keeps its old content and its Overview tab says so.
- **Off again:** screens keep what they show. A push to a schedule that has a date is refused, an urgent change too, until the event is removed. Taking only its dates away makes it play every week again, so the refusal says "Remove the event".
- The portal learns of it from the session, as of the directory switch. The end-to-end stack and the cross-organisation test have it on; another integration test turns it on itself.
- It goes away when every screen can show version 8.

**Production is not live yet** (CMS-37), so today the setting protects nobody. It matters if production opens before its Linux screens run the writing release.

Considered for the save: counting how often each pair of dates is held, as the directory rule counts each directory. An event has no id and the events are replaced as a set, so taking away one of two dates would look like a new pair and be refused.

| Option | For | Against |
|---|---|---|
| **One setting for version 8** (chosen) | Nobody can send version 8 to a screen before TINNOX turns it on; it covers both features | One more setting, and somebody must turn it on and later take it out |
| No setting | Nothing to build, turn on or take out. Fair if production opens only after its Linux screens run the writing release | Before that, one dated event keeps every Linux screen on its schedule on the old content, and later urgent changes do not reach them either |
| No setting, and the second pull request waits for the writing release | Nothing to build or take out | The dates stay on a branch until then, and cannot be tried on the test site |
| A switch for each organisation, as for web pages and maps | A customer whose screens are ready need not wait for the others | A column on the organisation, one more name in the staff tool and a switch for each customer, for something needed only during a rollout |

## 7. Server and portal (second pull request)

- **API.** The events of `POST` and `PUT /api/schedules` carry `startDate` and `endDate`, required and null for none, so a client that does not know them is refused instead of deleting them. The routes, roles, stale-save check and audit row stay as they are.
- **Editor.** Each event can be limited to dates: first day and last day, both optional. A half-typed date is an error, never "no limit", and a year must have four digits. Under them, in words:
  - the last run, for example "Last plays Thu 31 Dec 2026, 22:00, until Fri 02:00", which answers the question past midnight;
  - on an event with dates that is not first in the list: "Events above this one still win at the same times. Move it up if it should replace them on these days." A new event goes to the bottom of the list, so without this a one-day exception loses to the weekly event it was made to replace.
- **"Ended".** An event whose last run is over gets this mark and stays; nothing is deleted. The mark says to remove it if it is not needed again, and why (section 3). It is judged by the clock and zone of the person who looks, and says so ("by this computer's clock"), because it can be up to three hours early for a Perth screen seen from Sydney. It speaks of what the editor shows: a screen that has not had the dates pushed still plays the event, as with every change here. Considered: the clocks of the screens that use the schedule. Exact, but it needs two whole lists, and rules for when they do not load or no screen uses the schedule.

## 8. Steps

1. **The base**, first pull request: the contract with version 8 and the frozen older app items; the shared rule; the browser player, which reads version 8; the server's version choice, builder, push comparison and play records, for a schedule and for zones (nothing gives them a date yet); 0036; the setting; documents. It changes nothing on a screen. The session gains one field for the setting, so open portal tabs are reloaded once after the release.
2. **The dates**, second pull request: 0037, API, planner with its refusal, editor, documents, the manual test plan, and an end-to-end test of a dated event on a browser screen. The answers about schedules change, so open portal tabs are reloaded once more. CMS-200's last part comes before or after it.
3. **The Linux player reads version 8**, a small pull request when 1, 2 and CMS-200's last part are on `main`: the versions a stored record takes, the pins of level 4, the next number. Before that release is cut, both features are tried on the test site; until then version 8 can still be corrected.
4. **The Linux player stores it**, once the reading release was built from `main`.

Michael decides the numbers and cuts the releases.

## 9. Agreed

Michael agreed to all four points on 26 December 2026. The session that coordinates CMS-199 and CMS-200 put them to Michael in short, with one more question of its own, and the whole answer was "Yes". What was agreed:

1. **Two small migrations**, 0036 and 0037, as section 5 has them. No existing data changes; nobody gets new access. Another migration, a grant, or a change to either goes back to Michael first.
2. **Version 8** brings the two dates and the new text settings and nothing else, and is written only for content that uses one of them. **Layouts in schedules left it.** This changes the decision of 21 December 2026, which gave both the same version; they and a yearly repeat wait for a later one.
3. **One setting**, `MANIFEST_V8_ENABLED`, for the dates and the text settings, off in production until the screens' players read version 8.
4. **The Linux player learns version 8 last**, in a small third pull request after CMS-200 is finished. Browser screens read it from the first one.

Limits to know: the dates name the day an event starts; an ended event is still checked at every push until it is removed; and a Linux screen with no clock battery that restarts without a network can play an ended event again until it is online.
