# Portal v2, stage C: apps that use outside data (CMS-3 design and P2-06 review)

Date: 2026-12-27. Status: **PROPOSED, phase 1 only.** Nothing here is decided. Section 10 lists what Michael decides; no product code, migration or test is written until he has answered. Card CMS-3. Written by Fable 5.2. Every claim about existing code or documents was read at `origin/main` `d83534f8`; nothing was run. Every claim about how Docker, the server's firewall, Node's network code or a provider's service behaves is marked "unverified pending runtime" and listed in 5.8. The provider facts of section 4 were read from the providers' own pages on 27 December 2026 by three research agents (Opus 5.6) and judged here. The whole note was attacked by a separate Opus 5.6 pass that did not write it (section 11).

Sources: P2-06 (`README.md:16`); DEC-13, DEC-15, DEC-23, DEC-36, DEC-38 (D3) and DEC-49 (`../decisions-2026-11.md`); the web pages review this one is modelled on (`stage-c-web-pages.md` section 5); the outbound rules (`eslint.config.js:109-135`, `:2105-2126`; `scripts/lib/server-no-fetch.ts:23`); the media worker's isolation (`infra/deploy/compose.yml:78-112`, control B8); the server's network rules (`infra/aws/environment.yml:235-258`, `:449-453`); the Yodeck walkthrough's weather and RSS rows (`../yodeck-gap-analysis-2026-11-28.md:250`, `:270-272`); manifest version 8 (`schedule-event-dates.md` on branch `claude/schedule-event-dates-editor`, pull requests 374 and 375, not merged).

**What it delivers.** Two new built-in apps. **Weather** shows the current temperature and conditions for one Australian place. **Feed** shows the headlines of one RSS or Atom feed as plain text. Both go into playlists and layout zones like a clock or a ticker. Both are off for every organisation until TINNOX staff switch them on for that organisation.

**Model in seven sentences.** Today no TINNOX server fetches anything from an address a customer gave. This design keeps that true for the API and the media worker, and adds one small new process, the **data fetcher**, which is the only thing that may fetch, has no database access and no secret of the API's, and can reach only public internet addresses. The API asks it for data through files in a shared folder and treats every answer as untrusted. What it brings back is stored as the organisation's own data: numbers and a fixed word for weather, short plain text for a feed. A screen never contacts a weather provider or a feed: it reads the stored data from the API with its own device credential, about once a minute. The publication never changes; only the data does. If the data gets old, or the feature is switched off, the app hides by itself.

**Not in this build** (named, so nobody assumes them):
- Forecasts, radar, weather warnings, several places in one app, a place taken from the screen's location, Fahrenheit.
- Feed images, links, QR codes to articles, HTML, sound or video from a feed, feeds behind a log-in, feeds on a private network, JSON Feed, preset publisher feeds (each publisher's terms need their own check).
- Any other outside-data app (calendars, social feeds, BI dashboards, stock tickers). P2-06 keeps third-party cloud connectors out of scope, and each new kind needs its own review.

A word on names: the Linux device already has a "fetcher" (its own Unix user, uid 943, which downloads media). The new server process here is always called **the data fetcher**. They share nothing.

---

## 1. What a user can do

### 1.1 Weather, the smallest first version

- A member with `content.write` (Editors and up, DEC-35) adds a Weather app on the Apps page: a name, **one place chosen from a list of Australian places** that is built into the portal, whether to show today's minimum and maximum, and the two colours every app has.
- The member types nothing that is sent anywhere. The place list is a file in the product, so finding a place sends no request.
- On a screen the app shows: the place name, the temperature in degrees Celsius with the time of the reading ("as at 2:30 pm", in the site's time zone), one of about twelve fixed condition words with a matching picture drawn by the player ("Sunny", "Showers", "Storm"), the minimum and maximum if chosen, and the provider's credit line where its terms ask for one. With the recommended provider the condition word and the minimum and maximum are today's forecast, and the app says so (4.4).
- The portal shows the same picture as a preview, and a plain status: "Working", "Waiting for the first reading", or "No reading right now".
- It is information. It shows no warnings and is not a warning service (5.5, O23).

### 1.2 Feed, the smallest first version

- A member with `content.write` adds a Feed app: a name, **one public `https://` feed address**, how many headlines (1 to 10), seconds per headline (5 to 60), whether to show the short summary under each headline, and the two colours.
- On a screen the app shows one headline at a time, in the player's own typeface, with the feed's title as a small heading. Text only.
- The portal shows the headlines it would show, and a plain status: "Working", "Waiting for the first check", "The feed cannot be reached", or "This address is not a feed we can read".
- A **Pause** button stops the app on every screen within about a minute, without a push (3.4).
- The member is told in the form: public feeds only; text only; the headlines are whatever the feed's owner publishes, so use feeds you trust; changes to the address reach screens within about 15 minutes without a push.

### 1.3 What both share

- They are app rows, so folders, tags, "where is this used", the playlist item of kind `app`, the `app.*` audit actions and the play record's `app_id` work unchanged (`packages/contracts/src/app.ts:19-40`).
- They are drawn by `packages/app-render` from data, with `textContent` only (`packages/app-render/src/dom.ts:1-2`). No frame, no HTML, no script, no image from outside.
- Limits per organisation: at most 10 Weather apps and 10 Feed apps (section 5.5, O16).

## 2. Who fetches

### 2.1 The options

| | Option | For | Against |
|---|---|---|---|
| A | **A separate data fetcher process.** A new container with no database access, none of the API's secrets, its own network that reaches only public addresses, and a folder it shares with the API | A fault in the HTTP code or the feed parser is held in a box that owns nothing. The API and the media worker still open no connection, and lint still proves it. The pattern exists: the media worker takes jobs through a folder (`apps/media-worker/src/exchange-file.ts:1-6`) | A new process, image, volume, network and firewall rules to build, review and keep running |
| B | **The API fetches.** | Least to build | The process that holds the database password, the session and signing secrets and the mail password would open connections to addresses customers typed, and parse what comes back. One request-forgery or parser fault is then a fault in everything. It ends the rule that lint holds today (`eslint.config.js:114-115`). Not recommended |
| C | **The player fetches**, each screen for itself | No server request at all | A browser page can read another site's feed only if the feed sends a CORS header for it, and a feed has no reason to (how many do is unverified, 5.8 item 7), so the Chrome-tab player could not be relied on at all. The player's policy would have to allow connections to any site (`connect-src` is `'self'` and the API today, `apps/player-web/index.html:18`), which gives any fault in the player page a way to send the device token anywhere. A provider key would sit on every device. The parser would run in the page that holds the token. Every screen's public address would go to the provider and the feed host (the cost RES-131 records for web pages). Not recommended |
| D | **Feeds only from a list TINNOX approves.** | No customer-typed address; staff read each feed's terms first | It removes the main use: a school, council or company wants **its own** feed. Staff work for every feed. And the server still fetches, so A is needed anyway. Kept as the fallback if Michael does not want customer-typed addresses (decision 3) |
| E | **Weather only, no feeds.** | Weather needs no customer-typed address: the host is fixed and the place comes from our own list | No RSS. Kept as the first shipping step, not the end state (section 9) |

### 2.2 Recommendation: A, with weather first

One data fetcher for both apps. Weather ships first, because the host it contacts is fixed in its own settings and nothing a customer types reaches a request. Feeds ship second, on the same process, and add the address rules, the redirect rules and the parser (section 9).

### 2.3 What happens to the rule "the server never fetches"

It becomes narrower and stays held by checks:

- **The API and the media worker still never fetch.** `OUTBOUND_SOURCES` and the second reading `scripts/lib/server-no-fetch.ts` stay as they are for them. Nothing in this design gives either a new client.
- **Only the data fetcher fetches**, and only through **one file**, its transport, the way `OUTBOUND_CLIENTS` allows `openid-client` in one file and `nodemailer` in another (`eslint.config.js:2121-2129`). The data fetcher's workspace joins `OUTBOUND_SOURCES` and `NO_FETCH_SOURCES`; every other file of it is refused the network modules and `fetch`.
- **What that one file may do** is fixed in section 5.4: `https` on port 443, to an address that was resolved once, checked to be public and then connected to as that exact address.
- The documents that state the old rule change with the build, not before: control B7's "no URL import" (`docs/security/control-matrix.md:31`), the web pages note's 4.3 and W12, and the lint message of `eslint.config.js:115`, which names the two approved clients. B7 stays true for media: nothing is imported into the library.

### 2.4 The seam between the API and the data fetcher

The data fetcher is one deep module with a small interface. A caller needs to know only this:

- **Ask:** one small file per request, written into the shared folder's inbox: a random id, the kind, and for a feed its address with the cache validators of the last answer. A weather request carries nothing but "refresh" when the source is the Bureau's national files (the recommendation of section 4), or a place's latitude and longitude from our own list when the source answers per place. **No organisation id, no app id, no member, no name.**
- **Answer:** one small file with the same id: for weather, readings made of numbers, times and one condition word from a closed list (one reading, or a table of the country's stations and forecast places, at most 512 KiB); for a feed, a title and up to ten entries of plain text, or "not changed" (at most 64 KiB); or one of three failure words (`not_reachable`, `not_a_feed`, `provider_error`).
- **Rules a caller relies on:** an answer may never come (the caller gives up after its deadline); an answer is untrusted (the API checks it with a strict schema and applies the text rules of 5.5 again); the data fetcher keeps nothing between requests except a short cache of weather readings by place.

Everything else is hidden inside: DNS, the address check, redirects, limits, TLS, the provider's format and key, the parser and its child process. The seam is the test surface: the data fetcher's own tests drive it through request files against local fixture servers, and the API's tests use a fake that writes answer files.

Why files and not a network call between the two: the data fetcher then has **no network path to the API at all**, and the API has no client. The folder is a new volume mounted by the API and the data fetcher only. The media worker does not mount it, so a fault there cannot read feed addresses.

## 3. How changing data reaches a screen

### 3.1 The options

| | Option | For | Against |
|---|---|---|---|
| a | **A small endpoint the player reads with its device credential**, `GET /player/outside-data` | Publications stay immutable. One more small request a minute, only for screens that show such an app. The server decides which data a screen may have, from the screen's own publication. Stopping an app needs no push | A new player route; a little more load |
| b | **A new publication for each change** | No new route | A publication and an audit row every few minutes for every screen; "assign, then push" (P2-05) would stop meaning anything; players would re-stage content all day. Not recommended |
| c | **In the heartbeat's reply**, as emergency messages are (DEC-40) | No new route | A new heartbeat version for every player; data on the hot path every 15 s; the heartbeat body is capped at 16 KiB for good reasons. Not recommended |
| d | **A signed link to a file at the edge** | Cheap to serve | A second signing scheme and cache to secure, for a few kilobytes. Not recommended |

### 3.2 Recommendation: option a

`GET /player/outside-data`, `Authorization: Bearer <deviceToken>`, like every player route (`docs/player-protocol-v1.md` section 2).

- **The player sends nothing but its token.** The server reads the display of the credential, the publication that display should be showing, the Weather and Feed apps that publication names, and the stored data of those apps, all inside the credential's own organisation (`readOrg`, as the manifest route does, `apps/api/src/routes/player.ts:554`). Since the request carries no id, there is nothing to probe: another organisation's app cannot be asked for.
- **The answer:** for each such app that has usable data, the app id, the data and how long the player may keep showing it. An app that is paused, switched off, failing or too old is simply absent. `ETag` and `304` as the manifest has; `Cache-Control: no-store`.
- **How often:** every 60 s, and only while the active manifest holds such an app. Rate limit 2 a minute per credential.
- **The answer never grows** (the rule of `GET /player/update`): a new fact later means a new path.
- A read writes no audit row (D3).

### 3.3 Offline, and how old data may get

| | Weather | Feed |
|---|---|---|
| How often the server refreshes | As often as the source issues: the Bureau's observation files every 10 minutes, its forecasts four times a day (section 4); a per-place provider every 15 minutes per place in use | Every 15 minutes per feed; slower after failures (5.5, O16) |
| The server stops handing it out when | The reading is more than **2 hours** old | The last successful check is more than **24 hours** old |
| An offline screen keeps showing its last copy for | **2 hours** after its last successful read | **6 hours** after its last successful read |
| Then | The app hides | The app hides |

- The player counts from when it last got an answer, on its own running clock, not from the wall clock, so a wrong device clock cannot keep old data alive.
- Weather always shows the time of the reading, so a reading that is an hour old says so.
- **Hides** means: in a playlist, the item is skipped; when nothing else is in the zone, the zone shows the app's own background colour and nothing else. It is not an error and raises no alert. A hidden turn writes no play record.
- After a restart with no network, the screen has no copy and the app stays hidden until the screen is online. The copy is kept in the page's memory only. On the Linux device that avoids a new stored format (`../linux-player-update-design.md` 7.3) and leaves nothing of a feed on the card.

### 3.4 A live app: what changes without a push (decision 8)

The publication names the app; the data comes from the app's row as it is **now**. So:

- **Pause, the place and the feed address take effect without a push**, within a refresh and a minute. This is the one exception to "editing changes nothing on a display" (P2-05), and the form says so. It is also the fast stop the review asks for (5.5, O13).
- **The look** (colours, how many headlines, seconds per headline, the summary, minimum and maximum) is in the manifest and changes at the next push, as for every app.
- The feed address is **not in the manifest**. A screen never learns it.

The other choice, freezing the source with the publication, would need a second table of sources, fetching for sources no app names any more, and a separate way to stop a bad feed. Not recommended.

### 3.5 Is a new manifest version needed? Yes.

- Players parse the manifest with strict objects, so a new app type is a new version (`docs/player-protocol-v1.md:475`). Version 8 is being finished now by CMS-199 and CMS-200 and may no longer gain a required part once a player release reads it.
- **Both app types go into one version, even though Feed ships later.** Otherwise Feed would need another version and, on the Linux device, two more releases (7.3).
- The version before it gets a frozen copy of its app item first, as version 7 did for version 8.
- **What may share that version:** layouts in schedules (CMS-203) and a yearly repeat, which `schedule-event-dates.md` section 3 already expects to arrive together in "one later version, 9". Sharing saves two Linux releases.
- **What must not be shared:** the switches (version 8's is a release switch that goes away; ours are security switches that stay, section 6); the migration file; and the review. If CMS-203 and this card share a version, **neither may be half in when a Linux reading release is cut**, the rule CMS-199 and CMS-200 follow.
- The coordinating session hands out the number. This note claims none and writes "the next version" throughout.
- The capability profile gains `outsideData`, true for the `browser` route (as `webPages`, `packages/contracts/src/capability.ts:34`), so a later route that cannot draw these apps is refused at publish (DEC-23).
- An older player that receives the next version reports `manifest_unsupported_version` and keeps its last content, as today.

## 4. Weather providers

Read on **27 December 2026**, from each provider's own pages, by three research agents (Opus 5.6); the Bureau's price list and its "not for commercial use" sentence were read a second time for this note. No account or trial was made, no key was asked for, no form was sent and no terms were accepted. No request named TINNOX, a person, a customer or this project. Terms are paraphrased, with the page given, so the wording must be read on the page before anything is signed. Prices are as published, before tax unless said. Australian dollar figures use DEC-14's rate (0.6928 USD per AUD, 1 October 2026) and are approximate.

### 4.1 What the app needs from a provider

For an Australian town: the temperature now, a word for the conditions, and today's minimum and maximum; fetched by our server, kept there, and shown on the public screens of many customers of a paid product.

### 4.2 The comparison

| Provider | Australian data | Paid product, public screens | Credit on screen | A year, and limits | Where requests go, and what they carry | Key | When it stops |
|---|---|---|---|---|---|---|---|
| **Bureau of Meteorology, Registered User feed** | The source itself: station readings every 10 minutes in seven state files, all states and territories; forecasts with a picture code and minimum and maximum, four times a day | Yes, under its Data Licence Agreement, which lists "Commercial" use. **Not** under the free feeds, which are "not for commercial use". Whether a product with many customers fits is not confirmed | Required: the Bureau's credit line, prominent | **A$1,998** (registration A$1,282, national observations A$358, national forecasts A$358), plus **A$1,335 once**; GST included. No call limit: the files are the same however many places we show | To the Bureau, in Australia (location of its servers not stated). **Nothing about a place or a customer**: we download national files | A log-in, not a key in an address | Change and outage notices and support for registered users; no uptime figure; either side may end the licence on two months' notice |
| WillyWeather (Australian company) | Bureau and other stations; forecasts; over 17,000 places; its own place search | The terms allow commercial display but forbid resale and giving third parties access; a product with many customers is close to that line. Not confirmed | Its name **and** logo, **and** the Bureau's credit | Not confirmed (shown only inside its sign-up form) | Not stated; coordinates or a place id | In the address path | It may suspend at any time and change the API without notice; 99.99% only on its Enterprise plan |
| Weatherzone / DTN (Sydney) | Its own and Bureau stations, and models | By contract only | Not confirmed | Quote only | Not confirmed | Not confirmed | Not confirmed |
| WeatherAPI.com (UK) | All countries; where its Australian readings come from is not named | Yes on every plan; one subscription serves one application; whether many customers are "one application" is not confirmed | None on paid plans, but a disclaimer must be shown to viewers | **US$75.60** (Starter, about A$109; 3 million calls a month) or US$702 (Business, about A$1,013, with a stated 99.9%). Current readings may be kept 60 minutes at most | UK and Finland, and a delivery network; coordinates and the key. Logs kept 30 days | In the address | 12 months' notice before an endpoint goes; credits for outages only on its highest plans |
| Visual Crossing (US) | "Global"; the Bureau is not a named source; station density in Australia unproven | Yes on every plan; its pricing page names display to the general public; storage with no time limit | None on Corporate; text or logo on cheaper plans | US$990 to US$1,500 (about A$1,429 to A$2,165) | Not stated; US company; coordinates and the key | In the address, or in a request body | 99.9% shown, no credit; it may end at the end of a billing period |
| OpenWeather (UK) | Global; the Bureau is listed for radar only | Yes, under an open-database licence with share-alike duties that need a lawyer's reading for a stored copy | Text, a link and its logo | US$480 (Startup, about A$693) | Not stated; coordinates and the key | In the address | Startup's stated availability is 95%. It retired one API version in 2024 and has marked the next for retirement with no date |
| Open-Meteo, paid (Switzerland) | **Model output, not station readings.** Its Bureau model has had no data since 26 June 2025 | Yes, with a subscription | A link to Open-Meteo beside the data | EUR 348 (1 million calls a month) | Europe and North America; coordinates and the key; logs 90 days | In the address | A 99.9% target, no credit; either side may end at the end of a period |
| Open-Meteo, self-hosted | The same models | Yes; the software is AGPL-3.0, the data CC BY 4.0 | The same | Our own server: 8 GB of memory and 100 GB of disk at least | Sydney if we host it there; the model files come from a public store in the United States | None | Ours to run; one model set in that store had not changed for four weeks on the day it was read |
| MET Norway | A global forecast of about 9 km, with no local correction for Australia; refresh no more often than every 3 hours | Yes, free, paid services included | A credit to MET Norway | Free | Norway; coordinates; the caller must name itself and a contact in every request | None | No guarantee; three outages in 2026 |
| Google Weather API | Australia supported; sources not stated | Not for a product whose main purpose is weather information; its terms must be passed on to our customers; current readings kept one hour at most | The Google Maps logo and a source line | US$234 to US$1,638 | Not stated; coordinates; Google may keep and use them | In the address, or a token | 99.9% with credits; 12 months' notice |
| Apple WeatherKit | Global | Doubtful: it forbids charging for its data in its original form | Apple's weather mark and a legal link | US$99 and up | Not stated | A signed token | Not stated |
| AccuWeather | Australia listed | **No** without a separate written licence: its terms exclude television-like and broadcast uses and claim patents that name digital signs | Name and logo | Only if licensed | Not stated | In a header | — |
| Tomorrow.io | Worldwide; lists the Bureau as a source | **No** for an account made on its site; a signed order is needed, also for keeping a copy | "Powered by" with a link | No public price | May process in the US | Address or header | — |

No provider states an Australian serving region. Only the Bureau's feed and a self-hosted server keep every request inside Australia, and only the Bureau's feed sends nothing about a place.

### 4.3 Where each fact was read

- **Bureau of Meteorology.** The free feeds are "free to access and are not for commercial use", and customers who need support and continuity are sent to Registered User Services with "Cloud (S)FTP": `http://reg.bom.gov.au/catalogue/data-feeds.shtml`. Prices for 2026/27, GST inclusive (establishment A$1,335; registered-user FTP A$1,282 under "Annual Registration Fees"; IDB00009 national 10-minute observations A$358; IDBZ0009 national text forecasts A$358): `https://reg.bom.gov.au/other/charges.shtml`. Registering is by e-mail to the Bureau with business details and product numbers, after reading the licence: `https://reg.bom.gov.au/reguser/reguser.shtml`. The licence (the copy dated 24 June 2026): `https://reg.bom.gov.au/climate/data-services/request-examples/bureau-data-licence-agreement.pdf`. The observation files (IDD60920, IDN60920, IDQ60920, IDS60920, IDT60920, IDV60920, IDW60920): `https://reg.bom.gov.au/catalogue/Observations-XML.pdf`. The forecast files: `https://reg.bom.gov.au/catalogue/Bureau_of_Meteorology_text_forecasts_user_guide.pdf`. The default copyright terms, which forbid scraping the website: `http://reg.bom.gov.au/other/copyright.shtml`.
- **WillyWeather:** `https://www.willyweather.com.au/terms.html` (section 13), `https://www.willyweather.com.au/info/api.html`, `https://www.willyweather.com.au/api/docs/weather.html`.
- **Weatherzone / DTN:** `https://business.weatherzone.com.au/science-and-technology/information-sources/`, `https://apac.dtn.com/industries/digital-media-platforms/`.
- **WeatherAPI.com:** `https://www.weatherapi.com/pricing.aspx`, `https://www.weatherapi.com/terms.aspx`, `https://www.weatherapi.com/privacy.aspx`, `https://www.weatherapi.com/docs/authentication/`.
- **Visual Crossing:** `https://www.visualcrossing.com/weather-data-pricing/`, `https://www.visualcrossing.com/weather-services-terms`.
- **OpenWeather:** `https://openweathermap.org/price`, `https://openweathermap.org/full-price`, `https://openweathermap.org/faq`, `https://openweathermap.org/guide`, `https://openweathermap.org/api/one-call-4`.
- **Open-Meteo:** `https://open-meteo.com/en/pricing`, `https://open-meteo.com/en/terms`, `https://open-meteo.com/en/licence`, `https://open-meteo.com/en/docs/bom-api`, and the getting-started page of its source repository.
- **MET Norway:** `https://docs.api.met.no/doc/TermsOfService`, `https://docs.api.met.no/doc/FAQ.html`, `https://docs.api.met.no/doc/locationforecast/FAQ.html`.
- **Google:** `https://cloud.google.com/maps-platform/terms/maps-service-terms` (clause 22), `https://developers.google.com/maps/documentation/weather/policies`, `https://developers.google.com/maps/billing-and-pricing/pricing`.
- **Apple, AccuWeather, Tomorrow.io:** their terms pages, as the research notes list them; `https://developer.accuweather.com/documentation/terms-of-use`, `https://www.tomorrow.io/legal/terms-of-service/`.

The research notes, with every page and a confirmed or not-confirmed mark on each line, are kept outside the repository with the session's notes.

### 4.4 The Bureau of Meteorology, and what its terms allow

- **Its website may not be read by a program.** The copyright page forbids scraping, and `www.bom.gov.au` answered every automated read on the day with a refusal (as the web pages bench found, `../bench-2026-12-13-cms18-web-pages.md:289`). Nothing here depends on that site.
- **Its free data feeds may not be used in this product.** They are not for commercial use, and the default terms forbid passing the material on.
- **Its paid feed may be**, under the Data Licence Agreement: commercial use is listed, and data may go to others only as part of the licensee's own product, never as the original files. A weather app on a sign is such a product on a plain reading. **Whether a product sold to many customers fits, and whether any fee per customer or per screen applies, must be asked of the Bureau in writing before anything is built on it** (decision 2).
- **Duties that come with it:** the Bureau's credit line on the app, clearly visible (a sign cannot carry the link the licence also asks for, so the format needs the Bureau's agreement); "Bureau" and "BOM" not in a product name; no suggestion of endorsement; the Bureau may audit; the licensee indemnifies the Bureau; warnings, if ever shown, exactly in the Bureau's words. This design shows no warnings.
- **What the data is:** nearly every station gives a temperature (768 of 796 in one reading of the files); few give a word for the weather (83). So the temperature is a station reading with its time, and the condition picture and the minimum and maximum are **today's forecast** for the nearest forecast place, labelled as a forecast.
- **How it arrives:** as files, by FTP or the Bureau's "Cloud (S)FTP", not through a web API. This design takes SFTP only, to that one host, with the host's key pinned. **If the Bureau offers these products by plain FTP only, the choice comes back to Michael:** plain FTP sends the log-in unprotected and cannot prove the files are the Bureau's.

### 4.5 Not confirmed

- The Bureau: the licence dated October 2026 (the June 2026 copy was read; the newer one is on the site that refuses programs); whether a product with many customers is a permitted "Licensee Product" and at what fee; whether the three product charges are per year (the page puts them under annual fees but the rows do not say so); whether SFTP is offered for these products; where its servers are; any uptime figure; the on-screen form of the credit.
- WillyWeather: its price, its caching rule, its hosting, and whether showing its data on our customers' screens is allowed.
- WeatherAPI.com: whether many customers are "one application"; the source of its Australian readings.
- Visual Crossing: its attribution rule on two plans, its hosting, how close its Australian readings are to the Bureau's.
- Every provider: how accurate its readings for Australian towns are. Nobody compared them.
- No terms page read mentions public display screens or signage by name, except AccuWeather's, which is against it.

### 4.6 Recommendation

**The Bureau of Meteorology's Registered User feed: about A$1,998 a year, plus A$1,335 once, GST included**, if the Bureau confirms in writing that the product fits its licence. Reasons:

1. **Nothing about a customer leaves.** We download the same national files whatever places customers choose. Every other provider is told a place for each request, and none serves from Australia.
2. **It is the source.** The Australian providers pass on the Bureau's readings and ask for the Bureau's credit beside their own. Councils, schools and tenders know the name.
3. **A fixed price with no call limit**, so the cost does not grow with customers and there is no quota to run out of.
4. **No key in an address**, and the terms and notice periods are a government agency's published ones.

What it costs beyond the fee: a signed licence with an indemnity and an audit right, which Michael reads and signs; weeks of lead time; SFTP as a second protocol in the transport file; parsing the Bureau's XML, which puts the parser child into Part 1; and a credit line on the app.

**The fallback**, if the Bureau says no, takes too long, or offers plain FTP only: a per-place HTTPS provider behind the same answer shape. Of those read, WeatherAPI.com is the cheapest with clear terms (about A$109 a year; a disclaimer on screen; UK and Finland), and Visual Crossing says most plainly that public display is allowed (about A$2,165 a year with no credit needed; US). Either needs its open question answered in writing and a check of a few towns' readings against the Bureau's. Changing provider later costs one client file in the data fetcher, the place list's ids and the credit line; the answer shape, the stored data and the app do not change.

## 5. Trust: the P2-06 data-flow and threat review

P2-06 asks for a written data-flow and threat review before outside content reaches a display. This section is that review for the Weather and Feed apps. It covers nothing else.

### 5.1 What changes

Today every byte a screen shows was uploaded by a member and checked by the media worker, or is a web page the screen loads by itself (CMS-18). **With these apps a TINNOX server, for the first time, opens connections to hosts that customers choose, and reads what they send back.** Two statements stop being true as written: control B7's "No URL import exists" (`docs/security/control-matrix.md:31`), and the web pages note's "The server never fetches or resolves the address" (`stage-c-web-pages.md` 4.3, W12), which stays true of a web page's address and of the API, but no longer of every TINNOX server. The threat model asks for its revision when "a new route, role or external service is added" (`docs/security/threat-model.md:124`); a weather provider and every feed host are external services.

### 5.2 Actors

| Actor | Assumed | Is given, by design | Must not get |
|---|---|---|---|
| **A feed host**, and whoever controls it or its DNS | Hostile | One `GET` every 15 minutes from TINNOX's server address; up to ten short lines of text on the customer's screens | A request to any private address; any other organisation's data; anything but text on a screen; the server's time or memory beyond the limits |
| **The weather provider** | Honest but may fail, change or be taken over | That TINNOX downloads its files; with a per-place provider, a place's coordinates and TINNOX's key | Anything about an organisation, a screen or a person; any way to put text on a screen |
| **A member with `content.write`**, or a phished one | May be hostile | To set a feed address and a place for their own organisation | To make the server reach an internal address; to learn what other organisations fetch; to use TINNOX's server against a third party |
| **A member of another organisation** | Hostile | Nothing | Any sign that an address, a place or an app of this organisation exists |
| **The data fetcher, taken over** (a fault in Node's HTTP or TLS code) | Possible | What it already has: the public internet, the provider key, the requests that pass through it | The database, the API, the media, the server's own network, the cloud's metadata service, any organisation's id |
| **The parser child, taken over** | Possible | One feed's bytes | Any network, any file, any other feed |
| **A player** | Untrusted (B14) | The data of the apps in its own publication | Any other data; any address |

### 5.3 Data flows

1. **Member to API:** the place id or the feed address, and the look, over the portal's session. Stored as tenant content. Not fetched in the request; not logged.
2. **API to data fetcher:** a request file with a random id and either coordinates or a feed address. No organisation, app or member. Written to a volume only those two mount.
3. **Data fetcher to DNS,** then **to the provider or the feed host,** directly, from the server in Sydney. With the Bureau's feed the provider learns only that TINNOX downloads the national files it has licensed: **no place leaves at all.** A per-place provider would learn a place's coordinates and TINNOX's key. A feed host learns that someone at the server's address reads its feed every 15 minutes. **None learns which organisation, which screen or how many.** No cookie, referrer or credential is sent to a feed host.
4. **Back:** the provider's answer or the feed document. The parser child turns a feed into a small list of plain text. The data fetcher writes an answer file.
5. **API:** checks the answer against a strict schema, applies the text rules again, and stores it in the organisation's own row.
6. **API to player:** the stored data, over the device credential, to that organisation's own screens that show the app.
7. **Nothing a customer stores leaves Australia** except what flow 3 names: for a feed, the address the customer chose, sent to the host that already owns it; for weather, nothing with the Bureau's feed, or the coordinates of a town with a per-place provider. Decision 2 puts this reading of DEC-13 to Michael, as decision H of the web pages note did.

### 5.4 The data fetcher's network rules

These are the controls the threat table leans on most, so they are stated once, in full.

**The transport file, the only code that opens a connection:**

1. **The address is judged as text first,** with the web pages validator `checkWebAddress` (`packages/contracts/src/web-page.ts`; built and tested with a 172-row table, `stage-c-web-pages.md` 9.1): `https:` only; a host name, never an IP address in any spelling; no user name or password; port 443 only; no `localhost`, `.local`, `.internal`, `.home.arpa`, `.lan`, `.corp` and the other reserved names; no one-label host; none of TINNOX's own domains; no control or text-direction character; at most 2,048 characters. The API judges it when the member saves; the data fetcher judges it again before every request.
2. **The name is resolved once, to IPv4 addresses only.** The first version makes no IPv6 connection at all, which removes every IPv6 form (mapped, NAT64, 6to4, Teredo, unique-local) from the question. A feed on a host with only IPv6 is `not_reachable`; that is a stated limit.
3. **Every address in the answer must be public.** Refused: `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16` (the cloud's metadata service is here), `172.16.0.0/12`, `192.0.0.0/24`, `192.0.2.0/24`, `192.88.99.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, `198.51.100.0/24`, `203.0.113.0/24`, `224.0.0.0/4`, `240.0.0.0/4`, and the server's own network range and public address, which the deployment names. If **any** address in the answer is refused, the request is refused; a name that answers with one public and one private address gets nothing.
4. **The connection is made to the address that was checked,** not to the name. The name is used only for the TLS check and the `Host` header. Nothing is resolved twice, so a DNS answer that changes between the check and the connection (DNS rebinding) has no gap to use.
5. **Redirects are followed by hand, at most three,** and each one starts again at rule 1. A redirect to `http:`, another port, an IP address, a private name or a private address ends the request. Weather follows no redirect at all: its host comes from the data fetcher's own settings, never from a request. If the weather source is the Bureau's feed, that one fixed host is reached by SFTP with its host key pinned, the single exception to "port 443 only"; plain FTP is not built (4.4).
6. **`GET` only, HTTP/1.1, TLS 1.2 or newer, the system's certificate list, and no switch to ignore a certificate error.** No proxy setting is read from the environment.
7. **The request asks for no compression** (`Accept-Encoding: identity`), and an answer that is compressed anyway is refused. So nothing is ever decompressed, and a decompression bomb has nothing to work with.
8. **Limits:** 3 s to resolve, 5 s to connect, 10 s to the headers, 15 s in all; at most 1 MiB of body for a feed and 64 KiB for weather, cut off while reading; a `Content-Length` above the limit is refused before the body. Only status 200 and 304 are answers.
9. **It logs** a request's random id, kind, result word, time taken and byte count. **Never** an address, a host, an IP address, a header or a body.

**Outside the process, because a taken-over process ignores its own rules:**

10. **A network of its own.** The data fetcher's container is on a Docker network that no other container is on. It is not on the `edge` network of the API and the edge (`infra/deploy/compose.yml:114-118`), so their names do not resolve for it and it cannot reach their ports.
11. **Firewall rules on the server** for that network's range: allow TCP 443 to public addresses, the weather source's one host and port if it is not 443, and DNS to the resolver; drop everything to private, link-local and loopback ranges, to the server's own addresses and to every other port. This is the rule that keeps a taken-over data fetcher from the database's port: the server's security group lets the **server** reach the database (`infra/aws/environment.yml:274-281`), and a container's traffic leaves as the server's. No such firewall rule exists today (nothing under `infra/` sets one); it is new, and it is unverified pending runtime.
12. **The cloud's metadata service** already refuses containers on a Docker network: session tokens are required and the answer may travel one hop only (`infra/aws/environment.yml:449-453`). Rules 3 and 11 refuse it again.
13. **A self-test at start,** in the manner of the media worker's (control B8): the data fetcher tries to connect to its own gateway, to a private address the deployment names and to the metadata address. If any of them connects, it refuses every request and says why. `release.sh` checks the same before it starts the container.
14. **The container** runs as its own user with a read-only root, no capability, `no-new-privileges`, and limits on memory, processes and CPU, as the other two do (`infra/deploy/compose.yml:50-58`, `:81-91`). It mounts the exchange volume and nothing else. It gets no settings file of the API's.

**The parser child** (feeds only):

15. The process that talks to the network **does not parse XML.** It hands the bytes of one feed to a child process that has no network and nothing writable, confined by the media worker's own tool (`apps/media-worker/confine/confine.c`: Landlock, and a seccomp filter that allows only Unix sockets, `:395-396`), one child per feed, with a time limit of 5 s and a memory limit. The child's output is a small list of plain text, read through a capped pipe and checked by the parent, and again by the API.
16. The parser is a small streaming XML parser written in JavaScript (a new dependency, decision 9). **A document with a `DOCTYPE` is refused before parsing.** Feeds do not need one, and without one there are no entity definitions: no entity expansion attack and no external entity. Also refused: more than 32 levels deep, more than 20,000 elements, a root that is not `rss`, `feed` or `rdf:RDF`, and any encoding but UTF-8 or Windows-1252 (decoded strictly, so invalid bytes refuse the document).

### 5.5 Threats and controls

Each test named here is to be written with the step that builds the control (section 9); none exists yet. "Fixture" means a local test server that plays the hostile host.

| # | Threat | Control | The test that proves it | Left over |
|---|---|---|---|---|
| **Request forgery** | | | | |
| O1 | A member enters an address that is, or points at, a private, loopback or link-local address or the cloud's metadata service, in any spelling (decimal, hexadecimal, IPv6, IPv4-mapped) | 5.4 rules 1 to 3: no IP address as text; only IPv4 is ever connected to; every resolved address must be public | The validator's table, extended; a table test of the public-address rule with every range above and their edges; a process test in which a fixture resolver answers each private form and nothing is connected | A range numbered from public space but routed inside a network we do not know (the server has none; RES-132 is the device's version of this) |
| O2 | DNS rebinding: the name is public when checked and private when connected | 5.4 rule 4: one lookup, and the connection goes to the checked address | A fixture resolver that answers public, then private; the test asserts one lookup and the connected address | None while the rule holds |
| O3 | A public host redirects to a private one, to `http:`, to another port or to a credentialed address | 5.4 rule 5 | A fixture that redirects each way, and a chain of four | None |
| O4 | Odd schemes and ports (`file:`, `ftp:`, `gopher:`, `:22`), credentials in the address | 5.4 rule 1; the same rules on every redirect | The validator's table | None |
| O5 | Names inside our own network: a compose service name, the database's name, `host.docker.internal`, TINNOX's own hosts | One-label names and reserved endings are refused as text; the data fetcher's network has no other container; an internal name that does resolve gives a private address, refused by rule 3; TINNOX's domains are refused by name | The table; a compose-level check that the data fetcher's network lists one container | None |
| O6 | The data fetcher is taken over and ignores its own rules | 5.4 rules 10 to 14: the firewall, the network of its own, the metadata limits, the self-test | The self-test's own test with a fixture that accepts; a deployed check in `release.sh`; on the test server, a probe from inside the container to the database port, the gateway and the metadata address | The firewall rule is the only thing between a taken-over data fetcher and the database's **port** (it has no password). **Unverified pending runtime** |
| O7 | The weather request is pointed at another host | The host is in the data fetcher's own settings; a request file carries no host (nothing at all, or coordinates only); no redirect is followed | A request file with an extra field is refused (strict schema); a fixture that redirects | None |
| **Hostile answers** | | | | |
| O8 | A slow or endless body, or a host that never answers | 5.4 rule 8; at most four requests at once, at most one per organisation (O16) | Fixtures: a body that drips, one that never ends, one that never starts | A slow host holds one of four slots for 15 s |
| O9 | A decompression bomb | 5.4 rule 7: nothing is decompressed | A fixture that answers with `Content-Encoding: gzip` unasked | None |
| O10 | XML entity attacks (the "billion laughs", external entities), very deep or very large documents | 5.4 rule 16 | A fixture file for each; the child's time and memory limits tested with a document that passes the rules but is slow | None known; the parser is a dependency (decision 9) |
| O11 | Wrong type or character set: HTML, JSON, a PDF, a picture, UTF-16, invalid UTF-8, a false `Content-Type` | The type header is not trusted either way: the document must parse as a feed with a known root; strict decoding | A fixture for each | A feed in another encoding is refused; a stated limit |
| O12 | A fault in the parser, or in Node's HTTP or TLS code | The parser runs in a confined child that holds one feed's bytes and can reach nothing (5.4 rule 15). The network process holds no parser, no database access and no secret of the API's (5.4 rules 10 to 14) | The confinement self-test at start (as B8's); a test that a child which exceeds its time is killed and the feed marked `not_a_feed` | A taken-over **network** process sees the feed addresses that pass through it, without knowing whose they are, and the provider key, and can forge answers, which the API cuts down to plain text of the allowed length |
| **Content on a public screen** | | | | |
| O13 | A feed is taken over, or turns offensive, and its text is on the customer's screens | It is text only and short (O14), so the harm is words. **Three stops, none needing a push:** the member pauses or deletes the app (screens online follow within about a minute); TINNOX staff switch feeds off for the organisation with the audited tool (the same minute); TINNOX switches feeds off for the environment. The form says to use feeds you trust. An offline screen hides the feed after 6 hours by itself | Integration: pause, then the player route no longer returns the app. End to end: a headline disappears from the simulator within the poll time after a pause and after a switch-off | Offensive text can be on screen from the feed's change until someone notices and stops it. An offline screen cannot be told, and shows its last copy for up to 6 hours |
| O14 | HTML, script or a link in a headline; control characters; text-direction overrides that reorder a line; huge text | The child keeps only the feed's title and each entry's title, summary and date, and drops everything else (links, enclosures, pictures, authors, embedded HTML content). Tags are stripped; the five XML entities, numeric references and a short fixed list of named ones are decoded; anything else is dropped. Control, format (`\p{Cf}`, which holds the direction overrides and zero-width characters), private-use and unassigned characters and line separators are removed; spaces are collapsed; the text is normalised. Lengths: feed title 60, headline 140, summary 280 characters, ten entries, 16 KB in all. The API applies the same rules again to the answer. The player draws with `textContent`, so anything that slipped through is shown as characters and never run | A table test of the text rules (the directory app and the web address validator have such tables); the API refusing an answer file that breaks them; a renderer test that a headline of `<script>` shows as text | A headline can still say anything in plain words (O13) |
| O15 | Images in feeds | **Left out of the first version.** An image would be a third party's file, fetched and decoded by us or by the screen, shown unseen by anyone, with no type, size or content check the media library applies. If wanted later it needs the media worker's checks and its own review | The child's output schema has no field for one | None |
| **Abuse and cost** | | | | |
| O16 | Too many feeds or fetches; one organisation starving the others | At most 10 Weather and 10 Feed apps per organisation. A feed is fetched at most every 15 minutes, with the validators of the last answer so an unchanged feed costs a `304`. After a failure the wait doubles, up to 6 hours. Saving an app asks for one early fetch, at most 12 an hour per organisation. At most four requests at once, one per organisation, organisations served in turn | Unit tests of the schedule; an integration test with two organisations where one has ten failing feeds and the other's feed is still fetched on time | Limits are per API process and in memory, as every rate limit is (T15) |
| O17 | Our server used to attack somebody else: many apps, or many organisations, pointed at one host | At most one request at a time and one a minute to any one host, across all organisations; `GET` only; a fixed small request; nothing a member types but the address reaches the request | A test with twenty feeds on one fixture host | The shared limit is a faint signal between organisations (O19) |
| **Tenant isolation** | | | | |
| O18 | Another organisation's app, data or address is read | The data is a row of the organisation, under forced row-level security and the tenant policy. The member routes are the app routes, with their cross-organisation cases. The player route takes no id (3.2). The job that stores an answer enters the organisation with an id the database gave it, never one read from a file (7.3) | `tests/integration/cross-org.test.ts` gains a case for every new route (it fails a route with none); the catalogue test for the new table's policy and grants | None |
| O19 | A shared cache tells one organisation what another fetches | **Feeds are never shared.** Two organisations with the same address get two fetches and two rows. The answer to a save does not wait for a fetch, so its timing says nothing. A member sees a coarse status and no fetch time. Weather readings are shared by place inside the data fetcher, which is public data about a town; the member sees the provider's reading time, not our fetch time | An integration test: two organisations, one address, two requests; the status of one does not change when the other saves | The one-a-minute-per-host limit (O17) can delay a fetch when another organisation reads the same host. The member cannot see fetch times, so the signal is faint |
| O20 | A feed address is a secret link and leaks | It is tenant content, in a column of its own, **not in the app's settings**, so no existing path that copies settings (the manifest, the push comparison, the audit detail) can carry it. It is never in an audit row (the closed detail types hold `{type}` and field names, as for a web page), a log line of the API or the data fetcher, an error shown to anyone, a heartbeat, a play record or the manifest. **A screen never receives it.** Errors are three words with no detail, so an error cannot be used to map a network. The request file that holds it is on a volume two containers mount, and is deleted when answered | `scripts/lib/audit-row-scan.ts` already fails an integration test whose audit row holds `://`; a new scan of the data fetcher's and the API's log output in the tests for the fixture's host name; the manifest schema has no field for it | Every member of the organisation can read it in the portal, as RES-134 records for web pages. It is in the database and its backups as tenant content |
| **Provider keys** | | | | |
| O21 | The provider key or log-in leaks, or is used by others | The Bureau's feed needs a log-in, a per-place provider a key (section 4). Either lives in the data fetcher's own settings file, written by `release.sh` from its own Parameter Store path, readable by that container's user only. It is not among the API's `RUNTIME_ENV_NAMES` (`apps/api/src/config.ts:283`), so the API cannot read, return or log what it does not hold. The portal and the players never see it. The data fetcher sends it only to the provider's fixed host, follows no redirect there, and logs no address. It is changed by writing the new value and restarting the data fetcher; no release | A start-up test: the API's configuration refuses the key's name; a log scan for the test key's value; the weather fixture asserts no redirect is followed | A taken-over data fetcher has it: the cost is a change of the key or log-in, and with a per-call provider its bill |
| **The players, and what the data means** | | | | |
| O22 | The Linux device's firewall, and the Chrome-tab player | **Nothing changes on either.** The player reads one more route of the API it already talks to. Its policy keeps `connect-src 'self'` and the API; no image feature, no firewall chain, no new stored format beyond the manifest version | The player's security-header test stays as it is; the build check on the policy | None new. RES-131 does **not** apply: a screen contacts no third party for these apps |
| O23 | Someone reads the weather on a sign as an official warning, or acts on an old or wrong reading | The app shows current conditions only: no warnings, no alerts, no forecast. It shows the time of the reading and hides after 2 hours. The temperature is refused outside −60 to 60 °C and the condition must be one of the fixed words. The form and the customer text say: information from the provider, not an official warning; for warnings see the Bureau of Meteorology and the emergency services. Emergency messages (DEC-40) stay the tool for telling people something urgent, and cover the app as they cover everything | Renderer tests for the reading time and the hide; the schema's ranges | The reading is the provider's. A wrong reading inside the range is shown |
| O24 | A member points a screen at a harmful feed, or a phished Editor does | The per-organisation switch is the customer's consent to outside content; `content.write` as for any content; the audit row names who and when | The roles matrix | As RES-135: the audit log cannot say what the feed pointed to |

### 5.6 What the data fetcher can reach if it is taken over

Asked plainly, because it is the centre of this design.

- **The parser child:** the bytes of the one feed it was given. No network, no file, no key, no other feed. It can return wrong text, which is cut down to plain text of the allowed length twice more.
- **The network process:** the public internet on port 443; the provider key; the requests passing through (addresses and coordinates, with no organisation attached); the exchange folder, where it can write false answers for requests it has seen. It cannot reach the database, the API, the media, the media worker, the edge, the server's own address or the metadata service **while the server's firewall rule holds** (O6). It holds no organisation id, so it cannot aim a false answer at a chosen customer except by knowing their feed's address.
- **So the worst case** is: wrong or offensive plain text, of bounded length, on the screens of organisations whose feeds pass through while it is taken over, and a provider key to change. Not a customer's media, sessions, people or screens.

### 5.7 Residuals this design would leave

**None is accepted here, and this note asks for no acceptance now.** They are listed so Michael sees them before deciding; each comes back to him, with its test result, before the part that causes it is merged. Numbers are the coordinating session's to give.

| | Residual | Bound |
|---|---|---|
| R-a | A feed shows whatever its host publishes. Text from a taken-over or changed feed is on screen until someone stops it; an offline screen shows its last copy for up to 6 hours | Text only, short; three stops without a push; per-organisation switch on written request |
| R-b | The server's firewall rule is the one control that keeps a taken-over data fetcher from the server's own network, and it is new | The self-test at start; the check in `release.sh`; the data fetcher has no credential for anything there |
| R-c | A taken-over network process sees feed addresses in flight and holds the provider key | No organisation is attached to an address; the key is changed without a release |
| R-d | Every member of the organisation can read a feed's address; the audit log cannot say what it was | As RES-134 |
| R-e | The one-a-minute-per-host limit is shared between organisations and can delay a fetch | No fetch time is shown to members |
| R-f | Weather is the provider's reading. It can be wrong or late, and stops if the provider stops | The reading time is shown; the app hides after 2 hours; not presented as a warning |
| R-g | The place of a weather app and the address of a feed go to parties that may be overseas | Nothing that names a customer, a person or a screen is sent (decision 2) |
| R-h | The fetch limits are counted in memory, per API process | As T15 for every limit |

### 5.8 Unverified pending runtime

Nothing here was run. Each item is a check for the build step named in section 9.

1. That a container on a Docker network of its own cannot reach another network's containers, and that server firewall rules for that network's range (the `DOCKER-USER` chain, or nftables) drop private ranges and the server's own addresses while public HTTPS and DNS work. Which tool the server's image has is not known.
2. That a container's traffic to the database leaves as the server's and is therefore allowed by the security group unless rule 11 drops it (assumed from how Docker's address translation works; it is the reason for rule 11).
3. That Node's `https.request` with a `lookup` function of our own connects only to the address that function returns, with the TLS check still made against the name; and that no later lookup happens on a kept-alive connection (the design keeps none).
4. That Node's `net.BlockList` judges every range of 5.4 rule 3 as the table expects.
5. That `tinnox-confine` confines a Node child in a second image as it does in the media worker's, on the server's kernel.
6. That the chosen XML parser, with a `DOCTYPE` refused beforehand, has no other way to expand an entity or reach a file.
7. That real Australian feeds (councils, schools, news) answer a request with `Accept-Encoding: identity` and a plain user agent, and how many use an encoding or a `DOCTYPE` this design refuses.
8. Every provider fact marked "not confirmed" in section 4, and the provider's real answer times and limits.
9. The load of one more request a minute per screen at 2,000 screens.
10. That the player's memory-only copy and the 60 s read behave on the Linux device as on the browser player (the page talks to the API directly on both).

## 6. Switches

As web pages have them (`stage-c-web-pages.md` 4.2), with one difference that matters: **switching off takes screens with it.**

- **Per environment, two settings of the API:** `WEATHER_APP_ENABLED` and `FEED_APP_ENABLED`, each `true` or `false` (the default); any other value stops the API at start. On in the end-to-end stack and the test environment; off in production until the first switch-on. **When both are off, `release.sh` does not start the data fetcher at all:** no process, no outbound request.
- **Per organisation, two flags:** `organization.weather_enabled` and `organization.feeds_enabled`, false by default. TINNOX staff set them with the existing offline tool `scripts/org-feature.ts`, which connects through `connectMigrator` from a controlled host and writes the flag and its audit row in one transaction (`org.feature_set` with `{ feature: 'weather' | 'feeds', enabled }`; `ORG_FEATURES` gains the two names, `packages/contracts/src/audit.ts:1064`). No portal route sets a flag and no permission key is added. The runtime role cannot write either flag: it holds no `UPDATE` on `organization` (`stage-c-web-pages.md` 9.2, choice 5).
- **Two flags, not one,** because the risks differ: Weather sends a town's coordinates to one reviewed provider; Feed lets members name hosts. A customer can have the first without the second.
- **What a switch gates:** creating the app, putting it into a playlist, publishing it (`weather_not_enabled`, `feeds_not_enabled`, new publish codes), fetching for it, and **handing its data to a player.**
- **What switching off does to screens that already show the app:** the next read of `GET /player/outside-data` no longer returns it, so within about a minute the app hides on every online screen of that organisation, and the rest of each playlist plays on. Fetching for that organisation stops in the same minute. Nothing is deleted: the apps stay listed, marked as switched off. An offline screen hides the app when its copy runs out (3.3). This is stronger than web pages, where a switch-off waits for the next push (RES-135).
- **The session** tells the portal which of the two is on, so the Apps page shows "Weather is not switched on for this organisation. Ask TINNOX to turn it on." and no broken control.
- **Staff checklists** (written into the operations document with the build). Switch-on: the organisation's written request is on file; it has been given the limits and the text of O23 and O13; the data fetcher's self-test passes on the host; every screen is on a player that reads the new version; the tool is run and its audit row checked. Switch-off: run the tool; confirm on one screen.

## 7. Data model and API outline

An outline for review. No migration file is written in this phase, and no number is claimed.

### 7.1 Tables and columns

- **`organization`**: two columns, `weather_enabled` and `feeds_enabled`, `boolean NOT NULL DEFAULT false`. No new grant: the runtime role reads the table and cannot update it.
- **`app.type`** may be `weather` or `feed`: `app_type_known` widened under its own name, the twin of `LIBRARY_APP_TYPES`. The app's `settings` hold only the look and, for weather, the place's display name. **Never the feed address.**
- **A new table, `app_outside_data`**, one row per Weather or Feed app, made in the same transaction as the app row:

| Column | Type | Note |
|---|---|---|
| `app_id` | `uuid`, primary key | With `org_id`, a composite foreign key to `app (id, org_id)` (`db/migrations/0007_stage_b_apps.sql:25`), `ON DELETE CASCADE`: the row goes with its app |
| `org_id` | `uuid NOT NULL` | The tenant column |
| `kind` | `text`, `weather` or `feed` | A check ties it to the columns below |
| `place_id` | `text`, weather only | An id of the built-in place list |
| `feed_url` | `text`, feed only | Checked: begins with `https://`, at most 2,048 characters (a second line under the validator, as `app_web_url_https` is, `stage-c-web-pages.md` 9.2 choice 4) |
| `paused` | `boolean NOT NULL DEFAULT false` | The member's stop |
| `next_fetch_at`, `last_tried_at`, `last_ok_at` | `timestamptz` | The schedule |
| `failures` | `integer NOT NULL DEFAULT 0` | For the growing wait |
| `failure_code` | `text`, null or one of three words | Never free text |
| `etag`, `last_modified` | `text`, at most 256 visible ASCII characters | The feed's cache validators |
| `data` | `jsonb`, null or an object of at most 16 KB | The checked answer |

- **Row-level security** forced, with the tenant policy on `org_id`, as every table the runtime role is granted (AGENTS.md section 2). The catalogue test's snapshot gains the table.
- **Grants to `tinnox_app`:** `SELECT`, `INSERT`, `DELETE`, and `UPDATE` on the columns the API writes (`place_id`, `feed_url`, `paused`, the schedule, the failure fields, the validators, `data`), not on `app_id`, `org_id` or `kind`. **No grant to `tinnox_definer`.**
- **Indexes:** the primary key, and one on `org_id` for the policy and the per-organisation read. None on `next_fetch_at`: an organisation has at most 20 such rows, and leaving the column unindexed lets its frequent updates stay cheap (from the Postgres skill: index what filters, keep hot updates off indexed columns).
- **`publication_manifest_shape`** takes the next schema version, in whichever migration, this card's or CMS-203's, lands first.
- **Locks:** short `ACCESS EXCLUSIVE` on `organization` and `app` (a column with a constant default, a widened check), no rewrite; `publication` read once to validate its widened check, as 0024 did. A `-- Locks:` line and an entry in `db/upgrade-tests.json`; no existing row changes.

### 7.2 Routes

| Route | Key | Notes |
|---|---|---|
| Create, read, edit, delete: the existing app routes with two more types, or routes of their own beside them as web pages have (`apps/api/src/routes/web-pages.ts`); step W1 decides | `content.write`, `content.delete`, `org.read` | The feed address and the place travel in the request and answer but are stored in the new table. A refused address is 400 at the field with a sentence of the validator's. Gated by both switches |
| `POST` pause and resume on an app | `content.write` | Sets `paused`; audited as `app.update` with the field name |
| `GET` an app's status | `org.read` | `waiting`, `ok` or `failing` with one of the three words, and the stored data for the preview. No fetch time, no upstream detail |
| `GET /player/outside-data` | The device credential | Section 3.2 |

- Every route gets its row in `ROUTE_PERMISSIONS`, its cross-organisation case and its roles-matrix case. Another organisation's app id answers exactly as a never-issued id: 404 from the lookup under row-level security.
- **Audit:** `app.create`, `app.update`, `app.delete` with `{ type: 'weather' | 'feed' }` and field names only, never the address, its host or the place. `org.feature_set` for the switches. Publishing as today.

### 7.3 The refresh job

- A job of the API, like the alert check, in a file that joins `JOB_CHANGE_FILES`. Every minute it takes the list of organisations, enters each with `readOrg`, reads that organisation's due rows (not paused, flag on, `next_fetch_at` passed), and writes request files.
- **Which organisations:** the existing lookup `displayAlertOrgs` (`packages/db/src/sec.ts:656`), which already returns every organisation's id for two jobs. **No new `sec.*` function and no new cross-organisation read.** Its stated purpose in the register widens to a third job; that is in decision 6. A function of its own that returns only organisations with due rows is the later step when there are many organisations.
- **Storing an answer:** the job remembers, in memory, which organisation and app each random request id belongs to. That organisation id is the genuine `OrgId` the lookup gave. When an answer file appears, the job enters that organisation with `changeAsJob` and updates the row, if the app still exists and its address or place is the one that was asked for. **An organisation id is never read from a file**, so a false answer file cannot name its target. If the API restarts, the memory is gone, stray files are deleted, and the rows are simply due again.
- **Not audited:** a refresh writes no `audit_event` row, as a heartbeat or a play record writes none. D3 needs a named reason for that, and a new reason is a decision (`packages/db/src/change.ts:82`): `outside_data_refresh`, in decision 6.

## 8. Portal

Michael's standing rule: **look and logic are clearly separate**, because the interface will be redesigned.

| Layer | Where | Holds | Does not hold |
|---|---|---|---|
| **Rules** | `apps/portal/src/lib/outsideApps.ts`, with its own unit test | Form defaults; which fields changed (a save sends only those, D24); the status-to-words table; the role-dependent sentences as `Guided` tables (the `NO_ROLE_TEXT` lint requires it); the place filter over the built-in list; the limits as numbers | Any JSX, any request |
| **Hooks** | `apps/portal/src/hooks/` | `useOutsideAppStatus(appId)`: reads the status while the editor is open and visible, and stops when hidden. Saves go through the one existing save hook (`lib/draftSave.ts`), which refuses input while a save is pending | Any markup, any wording |
| **Display** | `apps/portal/src/features/apps/` | `WeatherAppForm`, `FeedAppForm`, `PlacePicker`, `OutsideStatus`, `OutsidePreview`: values in, events out | Any rule, any request, any text chosen by role |

- The preview is drawn by `packages/app-render` from the stored data, the same code the player runs, so the portal cannot show something a screen would not.
- No request leaves the portal except through its API client (`TRANSPORT_FILES`); the place list is part of the bundle.
- From the web interface guidelines: the address field is a labelled `type="url"` input with spell-check and autocomplete off; errors sit beside their field and the first one is focused; a status change is announced through a polite live region; a long headline or feed title is cut by the existing component that keeps the full text as a title; the empty and the switched-off states are designed, not blank; loading text ends with "…".
- New pages and dialogs join the route manifest and the accessibility scans (`apps/portal/src/routes.manifest.ts`).
- The form's fixed sentences (public feeds only; text only; use feeds you trust; changes reach screens without a push; weather is not a warning) are part of the design, and Michael reads the wording once before the portal step merges.

## 9. Build steps

Models: Sonnet for mechanical pieces, Opus 5.6 for ordinary steps, Fable 5.2 for security-critical and difficult ones. The reviewer is never the builder's model. Every step is one pull request, built test-first (`tdd`), reviewed with `.claude/commands/review-change.md`; `security-review` and `code-review` at high run on the finished diff of each part. Nothing starts before Michael's answers, nor before layouts in schedules (CMS-203) has settled the manifest version.

**Weather and Feed ship separately, Weather first.** Weather proves the data fetcher, its network box, the player route, the switches and the new manifest version with no customer-typed address in play. Feed then adds only what is new and risky: the address rules on a server request, redirects, the parser and its child, and the text rules. The contracts and the migration carry both types from the start, because both must be in one manifest version (3.5).

**Part 1, Weather**

| # | Step | Security-critical | Build / review |
|---|---|---|---|
| W1 | Contracts: the two app types and their settings; the frozen app item of the version before; the next manifest version; `outsideData` on the capability profile; the publish codes; the request, answer and player-route schemas with the text rules; the closed audit details; `ORG_FEATURES`; the unaudited reason | Yes (schemas are the second line) | Opus / Fable; Sonnet for the test tables |
| W2 | Migration: section 7.1, with its upgrade test and the grants snapshot | Yes (grants, tenant) | Opus / Fable |
| W3 | **The data fetcher, weather only:** the new workspace; the exchange files; the one transport file with the pinned lookup and the public-address rule; the provider client (with the Bureau's feed: SFTP to its one host, and the confined parser child of 5.4 rule 15 for its XML files, brought forward from F1); the handling of the key or log-in; the self-test; the lint entries and the second reading; the image; the compose files with the network and volume; the server's firewall rules and the `release.sh` checks | **Yes** | **Fable** / Opus |
| W4 | API: the two settings; the staff tool's two features; Weather through the app routes; the refresh job; `GET /player/outside-data`; pause; cross-organisation and roles-matrix cases | **Yes** (tenant, switches) | **Fable** / Opus |
| W5 | Player and `app-render`: the read loop through the existing client; the weather drawing with its own pictures; the age rules and hiding; the next version in the browser player | No | Opus / Fable |
| W6 | Publishing and the report: the apps in flat, schedule and zone manifests; the publish gates; the push comparison; the report's type | The gates | Opus / Fable |
| W7 | Portal: section 8 for Weather, with the place list | No | Opus / Opus frontend round with `web-design-guidelines`; Sonnet for the place list file and wording sweeps |
| W8 | End to end with a fixture provider under a reserved `.test` name that production refuses (as T16); the threat model's new section, the control matrix and the operations checklists; the test-server probes of 5.8 items 1, 2 and 5 | Yes (the proof) | Opus / Fable |
| L | The Linux player's two releases for the new version, shared with CMS-203 | No | Sonnet / Opus |

**Part 2, Feed** (starts when Part 1 is on the test server)

| # | Step | Security-critical | Build / review |
|---|---|---|---|
| F1 | **The data fetcher, feeds:** the validator on every request; redirects; the limits; conditional requests; the feed parser in the confined child; the text rules; the hostile fixtures of 5.5 | **Yes** | **Fable** / Opus |
| F2 | API: Feed through the app routes; the address never in a log, error or audit row; the job for feeds; the per-host and per-organisation limits; the two-organisations-one-address tests | **Yes** | **Fable** / Opus |
| F3 | Player and `app-render`: the feed drawing, text only | No | Opus / Fable |
| F4 | Portal: the Feed form, status and preview | No | Opus / Opus frontend round |
| F5 | End to end with hostile feed fixtures; the checklists; the 5.8 survey of real feeds (item 7) | Yes (the proof) | Opus / Fable |

W1 first. Then W2, W3 and W5 in parallel (they share no files); W4 after W2 and W3; W6 after W4; W7 beside them; W8 last.

## 10. Decisions for Michael

Ten decisions. The recommended option is first in every row. Every migration, grant, residual, new dependency, new process, new outbound destination, provider, cost, setting and changed earlier decision of this design is in one of them. Nothing is built until they are answered, and an answer from a session or an agent is not Michael's.

| | Question | Options | Recommended | What it costs to change later |
|---|---|---|---|---|
| 1 | **May a TINNOX server fetch from outside at all, and which one?** Today none does, and lint and control B7 hold that. This adds a **new process**, the data fetcher: a new image, container, volume, Docker network and, for the first time, firewall rules on the server (5.4). It runs on the existing server, with about 256 MB of memory. The rule becomes "the API and the media worker never fetch; only the data fetcher does, through one file". B7's wording, the web pages note's 4.3 and W12, and the lint message change with the build | a) A separate data fetcher with no database access. b) The API fetches. c) Each player fetches. d) Do not build these apps | **a** | Tightening the box later is cheap. Moving the fetch into the API later would undo this review. Removing the feature is switching it off and deleting one container |
| 2 | **The weather provider, its cost, and how it reads against DEC-13.** The provider is a **new outbound destination** | a) The Bureau of Meteorology's Registered User feed: about **A$1,998 a year plus A$1,335 once**, GST included. Michael first asks the Bureau in writing whether a product with many customers fits its licence and at what fee, and whether SFTP is offered; then reads and signs the licence. Nothing about a place leaves; one fixed host is reached by SFTP, the single exception to "port 443 only". b) A per-place HTTPS provider now: WeatherAPI.com (about A$109 a year, UK and Finland) or Visual Crossing (about A$2,165 a year, US). A town's coordinates and our key go overseas with every request; nothing naming a customer does. c) Weather waits | **a**, with b as the fallback if the Bureau says no, is slow, or offers plain FTP only | One client file in the data fetcher, the place list's ids and the credit line. The licence can be ended on two months' notice by either side |
| 3 | **Feeds: whose addresses?** With a, the data fetcher may contact **any public host on port 443** that a member names | a) Members with `content.write` enter any public `https` feed address, in organisations TINNOX has switched on. b) Only feeds TINNOX staff have approved for that organisation. c) No Feed app | **a** | From a to b is adding a list. From b to a needs every control of 5.4 anyway, and they are built in both cases |
| 4 | **Order and shipping** | a) Weather first, Feed second, shipped separately; both app types in the same manifest version from the start. b) Both together. c) Feed first | **a** | If Feed is dropped after the contracts step, its app type stays in the manifest version unused |
| 5 | **Switches and settings.** New settings of the API: `WEATHER_APP_ENABLED`, `FEED_APP_ENABLED` (both off by default), and the limits of 5.5 (10 apps of each kind per organisation, 15 minutes between fetches) as `LIMIT_` settings. New settings of the data fetcher alone: the weather log-in or key, the server's own network range and address, its probe addresses. Per organisation: two flags set by TINNOX staff with the audited offline tool; switching off hides the app on that organisation's online screens within about a minute | a) As designed: two switches per environment and two per organisation, staff only. b) One switch for both apps. c) The organisation's Owner switches it in Settings | **a** | A flag is a column and a name in the staff tool. Giving the switch to Owners later is a route and a permission; taking it back from them is harder |
| 6 | **The database.** One **migration**: two columns on `organization`; two more app types; a new table `app_outside_data` under forced row-level security, with **grants** to the runtime role by column and none to the definer role; the manifest shape check. The refresh job finds organisations with the existing lookup `displayAlertOrgs`, whose stated purpose widens from two jobs to three: **no new `sec.*` function**. A refresh writes no audit row, under a **new D3 reason**, `outside_data_refresh` | a) As designed. b) A new `sec.*` function now that lists only organisations with due rows (a new cross-organisation read). c) Audit every refresh (about 100 rows a day for each app) | **a** | Adding the function later is one migration. An audit exemption is easy to end and hard to grant twice. The table's columns can grow; the feed address must never move into the app's settings |
| 7 | **The manifest version.** Both app types need the version after 8. It may be shared with layouts in schedules (CMS-203); the Linux player then needs its two releases once, not twice. The coordinating session gives the number | a) Share one version with CMS-203, with the rule that neither is half in when a Linux reading release is cut. b) A version of its own | **a** if CMS-203's contract is ready when step W1 starts; else **b** | A version can never be changed once a released player reads it. Sharing ties the two cards' dates together |
| 8 | **A live app, and how old data may get.** Pause, the place and the feed address take effect on screens **without a push**, the one exception to "editing changes nothing on a display" (P2-05). Weather hides when its reading is 2 hours old; an offline screen hides a feed after 6 hours; a feed that has failed for 24 hours is no longer handed out | a) As designed. b) The source is frozen with the publication, and a pause is a separate control. c) Other limits | **a** | The limits are numbers. Freezing the source later needs a second table and a new stop control |
| 9 | **New dependencies.** A small streaming XML parser, used only inside the confined child (candidate: `saxes`; its licence, upkeep and advisories are checked and the package named to Michael before the step that adds it). With the Bureau's feed, an SFTP client (a package, or the `sftp` program of the image; the same check). **No** HTTP client package: Node's own `https`. **No** new dependency in the API, the portal or the player | a) Accept in principle; each package by name before its step. b) Write our own parser | **a** | Replacing a parser behind the child's output shape is one file |
| 10 | **Residuals, the threat model and the wording.** Section 5.7 lists eight residuals this design would leave. **None is accepted by answering this.** Also to read once: the sentences on the form ("public feeds only", "use feeds you trust", "not an official warning") and the customer text | a) Each residual comes to Michael with its test result before the part that causes it is merged, as DEC-56 does it; the threat model and control matrix are rewritten in step W8 and F5. b) Accept the list as a whole at the end of each part. c) An outside security tester reads the data fetcher before the first production switch-on, as well as a | **a**; c is worth its price before the first customer has feeds switched on | Nothing is lost by adding c later, as long as it is before the first switch-on |

**Asked of the coordinating session, not of Michael:** one migration number (a second only if Feed is decided after Weather's migration is written); the manifest version number, and whether CMS-203 shares it; numbers for the residuals when they are registered; a decision number when Michael has answered.

**Earlier decisions this touches, for Michael to see:** DEC-49's direction D and the web pages note's W12 ("the server never fetches") are narrowed, not reversed: a web page's address is still never fetched by a server (decision 1). DEC-13 is read as it was for web pages: it covers data TINNOX holds; what leaves is public or was chosen by the customer (decision 2). P2-05 gets one named exception (decision 8). DEC-38's D3 gets one more unaudited reason (decision 6). DEC-15 is not touched: no controller vendor's cloud is involved. DEC-23 is followed: a capability per route (3.5). DEC-36 is followed: one player implementation, and no new durable state on the device.

## 11. The independent check

PENDING-SECTION-11
