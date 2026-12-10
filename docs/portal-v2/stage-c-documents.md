# Portal v2, stage C: PDF documents, and audio (CMS-17 design)

Date: 2026-12-09. Status: **DECIDED**, 2026-12-09 (DEC-43, `../decisions-2026-11.md`): option a for every lettered question of section 10, with B widened by per-page times and skipped pages, as Yodeck has them. Nothing is built. Card CMS-17. Every claim about existing code or documents was read at `origin/main` `8ca92e4`; nothing was run, and every figure is derived, not measured. Written by Opus; reviewed against the code by a separate Opus pass at high effort (Fable's usage limit was reached), whose confirmed findings are folded in. Revised on 2026-12-10 after a Fable review of section 5 and of the step 1 contracts: sections 4.1, 4.2, 5.2, 5.3 and decision E follow it, with Michael's two choices (Landlock ABI 1 with a seccomp filter, so the server's current kernel suffices; and the confined child encodes the page JPEGs). Step 2 (the worker) was built on 2026-12-10: section 5.4 says what was built, measured and checked, and what is still to be run on the test server.

Sources: `docs/decisions-2026-11.md` DEC-24 (PDF converted to images, release 1); `docs/tinnox-mvp-spec.md:58`, `:115` and `:360` (section 15, "PDF rasterised to one image per page at canvas size", page limit not set); `docs/open-questions.md:106` (A7, a PROPOSED assumption: "Audio is out of scope"); `docs/architecture-and-hardware.md:117` (question 15, the audio requirement, open per site); the stage C row of `docs/portal-v2/README.md:27`; tender row TR-14 in TINNOX's bid requirements matrix, outside this repository ("Display images, video and web pages", partial, PDF planned as CMS-17); Yodeck's documents and audio, `docs/research/round2/AV3-media-playlists.md:35`, `:76`.

**What it delivers.** A member uploads a PDF the way they upload a JPEG. The server turns each page into an image, and the Documents page lists the document with its page count and a preview of every page. The document goes into a playlist as one item with a time per page; on the screen the pages follow one another. Players see ordinary images: no player, supervisor or image release is needed, and Linux devices, browser players and old players all show documents as they are.

**Model in five sentences.** A PDF becomes one media row of kind `document` (the original, kept and downloadable) and one media row of kind `image` per page, each page row pointing to its document. Pages are made by the media worker with poppler's `pdftoppm`, inside the worker's existing no-network container; every parser of a job runs in one confined child per job, and the worker's parent process parses nothing (section 5, decision E). The API checks every page file, hashes it and stores it, as it does an upload; the library never lists page rows. Publishing expands a document item into its pages, so the manifest, signed media URLs, publication assets and play records are unchanged. Audio is not built (decision A): every publication stays muted.

**Not in this build** (named, with the seam each one keeps): audio files, background audio and video sound (section 2, decision A); PowerPoint and web pages (DEC-24, release 2; CMS-18 for web pages); rendering per display canvas (decision D); a document in a shuffled playlist (6); a PDF's links, forms, attachments and scripts, which are never followed or run; Huidu cards, whose route is not built (they would receive the page images, which they can show).

---

## 1. What exists today

- **Media kinds.** `image` and `video` only: `MEDIA_KINDS` (`packages/contracts/src/media.ts:15`), the MIME list `image/jpeg`, `image/png`, `video/mp4` (`:24`), and the database checks on `kind` and `mime_type` (`db/migrations/0001_schema.sql:196`, `:200`). The type is decided from the content, never the name. The same two enums also type the frozen manifest's assets (`packages/contracts/src/manifest.ts:24`, `:37-38`).
- **The worker.** `apps/media-worker` runs in a container with no network, a read-only root, a non-root user, no capabilities, 768 MB of memory, one CPU, `pids_limit: 128` and a 256 MB `/tmp` (`infra/deploy/compose.yml:77-99`). Its only interface is the jobs directory: the API writes `inbox/<id>` and `inbox/<id>.json`, the worker writes `outbox/<id>.json` and, for an image, `outbox/<id>.thumb.jpg` (`apps/media-worker/src/main.ts:1-18`). It inspects with `file-type`, then `sharp` in its own process for JPEG and PNG (`apps/media-worker/src/inspect.ts:69`, `:105`, `:225-238`) and `ffprobe` as a child for MP4 (`:131-170`). A job's timeout is capped at 120 s (`main.ts:34`); the default is 30 s (`mediaInspectionTimeoutMs`, `packages/contracts/src/limits.ts`).
- **The API's queue.** Jobs are inspected one at a time, and the API fails a job whose verdict is late: each job is allowed the inspection timeout once for itself and once for every job ahead of it (`apps/api/src/media/pipeline.ts:392-396`).
- **What the API trusts.** The API copies the original into storage and computes its size and SHA-256 itself (`pipeline.ts:580-586`). The thumbnail is the one thing the worker makes that the API stores, and it is a registered shortcut: "thumbnail content is worker-trusted and not tied to the source bytes; a compromised worker can inject or copy up to 512 KiB of image bytes between organisations. Upgrade by running a per-job worker that sees only one job's files." (`pipeline.ts:609`). A thumbnail is only shown in the portal. A page image would be shown on screens.
- **Publishing.** Each manifest asset is one media row: `assetId` is the media id, and `publication_asset` records `(position, media_id)` for every media asset (`apps/api/src/publishing.ts:951-959`). The manifest schema allows up to the absolute 500 assets (`packages/contracts/src/manifest.ts:61`, `limits.ts:111`); the browser route's `maxItems` of 200 is checked at publish over the whole schedule or layout, answering `too_many_items` (`packages/domain/src/capability.ts:68`, `packages/domain/src/sources.ts:49-50`). A zone can be shuffled (`manifest.ts:147`). Every manifest says `muted: true`, a literal (`manifest.ts:60`); the player sets `muted` and `defaultMuted` on every video (`apps/player-web/src/ui/presenter.ts:282-284`).
- **Portal.** Documents and Audio are sidebar entries and Add-media tabs marked Planned (`docs/portal-v2/stage-a.md:14`, `:93`).

## 2. Audio (decision A)

Recommended: **not now.** Keep Audio marked Planned and open a card when a customer asks for sound.

- Assumption A7 puts audio out of scope for release 1 (PROPOSED, never contradicted by TINNOX), and no tender row asks for it (TR-14 asks for images, video and web pages).
- The LED walls and pylons TINNOX installs usually have no speakers, and the senders take HDMI video only. Whether a site needs sound is question 15 of the site questionnaire, open per site.
- Sound is not a small addition. The manifest's `muted` is a literal `true`; the player mutes every video; unmuted autoplay needs Chromium's autoplay policy changed on the Linux image (a kiosk flag, so an image release through the Linux team); a volume and a quiet-hours rule per screen would follow (Yodeck has both: `AV2-registration-api.md:61`, `volume_schedule`); and the emergency message is built on "nothing plays sound" (`docs/player-protocol-v1.md:455`).
- What it would take later, so the seam is known: a manifest version with `muted: false` allowed per zone; video sound first (the files already carry it); audio files and background audio per layout after that.

## 3. A document and its pages

### 3.1 Rows

- **Document row.** `media` with `kind = 'document'`, `mime_type = 'application/pdf'`, the original's `storage_key`, `bytes` and `sha256` (computed by the API, as today), `width` and `height` of page 1's image, a new `page_count`, and the usual name, folder, tags and availability window. Its thumbnail is page 1's.
- **Page rows.** `media` with `kind = 'image'`, `mime_type = 'image/jpeg'`, a new `document_id` and `page_number` (1 to `page_count`), unique together. `original_name` is required on every media row (`0001_schema.sql:210`), so a page row carries "<document name>, page N", kept in step on rename. A page has no folder, tags, window or default duration of its own: those are read from its document.
- **Why page rows are media rows.** The manifest, `publication_asset`, the signed media URL route and the play records all key on a media id. Making each page a media row keeps every one of them unchanged, and keeps the player unchanged. The cost is that every path that reads `media` must know about pages; 3.3 names them.
- **Constraints (migration).** `kind` gains `'document'` and `mime_type` gains `'application/pdf'`; a document row has `page_count` between 1 and the limit and no `document_id`; a page row has `kind = 'image'` and both `document_id` and `page_number`; a page's organisation equals its document's, by a composite foreign key `(document_id, org_id)` to `media (id, org_id)`, the repository's pattern (`0001_schema.sql:215`, `:259`). The images-only default-duration check (`0005_portal_v2_stage_a.sql:77-79`) stays as it is: documents carry no default duration; the item's time per page is on the playlist item. Row-level security and grants follow `media`.
- **Contracts.** The manifest asset keeps its own kind and MIME enums, frozen at `image`/`video` and today's three types, so widening `MediaKindSchema` and `MediaMimeTypeSchema` for the library does not widen any manifest version.

### 3.2 States

A document is `processing` until every page is stored, then `ready`, or `failed` with a named reason. Page rows are inserted with the document's verdict, in the same transaction, already `ready`: there is never a ready document with missing pages, and never a page of a failed document.

### 3.3 Every path that reads media

| Path | Code | Rule for pages |
|---|---|---|
| Library lists, counts, filters, pickers | media routes and portal queries | `document_id IS NULL` |
| A playlist item | `loadMediaRecords` (`apps/api/src/media/rows.ts`), the item rules | A page id is refused like an unknown id, and refused in the database too: a stored "is page" column on `media` and a composite foreign key from `playlist_item`, so no route can store one |
| Media routes by id (get, update, delete, download) | `apps/api/src/routes/media.ts` | A page id answers 404. Row-level security already makes another organisation's page id and a never-issued id answer alike |
| The page strip | new `GET /media/:id/pages/:n` (the page's thumbnail, made with the page, at most 512 KiB; the full page only when it is opened) | Reads through the document; a cross-org case and a roles-matrix row like the thumbnail route's |
| "Where is this used" | the usage route (`media.ts:455-475`) | A document is in use when any of its pages is in a publication |
| Delete | `media.ts:585-594` | The retained check asks whether any page of the document is in `publication_asset`, not only the document's id; pages are soft-deleted with the document, in the same change. Without this a published document would hit the page foreign key and answer 409 |
| Signed media URL for a player | the existing route | Unchanged: a page is an image asset of the publication |
| Storage total | `usedBytes` (`media.ts`) | Counts the original and every page |

### 3.4 Deleting

Deleting a document soft-deletes its pages in the same change, under the existing rule for a file a publication still needs (`media.delete`'s `bytesRetainedForPublications`, `packages/contracts/src/audit.ts:417`). One `media.delete` row names the document, with `pageCount` added to its detail; the pages are part of that one change. A page cannot be deleted, renamed or moved on its own.

## 4. Converting a PDF

### 4.1 Steps in the worker

Steps 1 to 4 run in the job's confined child (section 5), which has no writable directory: everything it produces goes to the parent through pipes. Step 5 is the parent's.

1. **Type.** `file-type` names `application/pdf` from the content. A file named `.pdf` that is not a PDF fails `type_mismatch`, as today.
2. **Inspect.** `pdfinfo` (poppler), through an argument array with a timeout and an output cap: the page count, whether the file is encrypted, and each page's size. An encrypted file fails `document_encrypted` (a PDF that opens without a password but forbids printing is not encrypted for this purpose and is accepted). More pages than the limit fails `document_too_many_pages` (decision C). A page whose shorter side would render below 16 px at the render size (an extreme strip) fails `document_render_failed`.
3. **Render, one page at a time.** `pdftoppm -f N -l N` renders page N to its standard output (no file), so that its longer side is 3840 px (decision D), keeping the page's shape, with anti-aliasing. poppler rounds the size in floating point, so it can come out at 3841 px (unverified pending runtime): the child normalises it to exactly 3840.
4. **Encode** (child). `sharp`, inside the child, encodes the page as JPEG at quality 90 with full chroma (4:4:4, so coloured text stays sharp), and a thumbnail of it (at most 512 KiB). The child writes both to its output pipe as length-framed parts, one page after another, followed by one result message.
5. **Collect and verdict** (parent). The parent reads the pipe with a cap on every frame (8 MiB a page, 512 KiB a thumbnail, 64 KiB the result message) and on the whole job, checks that each page and thumbnail starts with the JPEG marker, that the result message passes its schema (`MediaJobResult`, with the page list), that the job id is the spec's (never the child's), and that the page count is within the configured limit, and writes the pages to `outbox/<id>.pages/` and then the verdict, `outbox/<id>.json`. A document's own thumbnail is page 1's, written as `outbox/<id>.thumb.jpg`. Anything wrong fails the whole document with `document_render_failed`; no partial document is stored.

Images and videos take the same path: their result message and thumbnail come through the same pipe, framed and capped, and the parent opens no file the child wrote.

**Time.** 50 pages at 3840 px on one CPU is estimated at 40 to 120 s including the JPEG encode (derived: 0.5 to 2 s a page for `pdftoppm`, one start per page, and about 0.3 s for the encode; not measured); one page at a time also keeps the child's memory to a page or two, so a document job takes the worker's 120 s ceiling, not the 30 s default. The font cache is built into the image (`fc-cache` at build), so the first job does not pay for it. **The API's queue must allow it:** today every job ahead counts as one default timeout (`pipeline.ts:392-396`), so a 120 s document would be failed by the API, and so would the jobs queued behind it. Each job's deadline becomes the sum of its own timeout and the timeouts of the jobs ahead of it. Step 2 of the build measures the time with a text PDF, a photo brochure and a slide export on the worker's limits, and the page limit follows the measurement if 50 does not fit.

### 4.2 What the API checks before storing a page

The same checks the thumbnail has (`pipeline.ts:499-537`), for every page file: a regular file opened without following links, owned by the verdict's writer, a JPEG by its magic bytes, within a size cap (8 MiB a page; derived from a 3840 × 2716 photo page at quality 90), and with exactly the pages the verdict lists, numbered 1 to `page_count`, no more files. The API computes each page's SHA-256 and stores it under `<org>/<uuid>` like any media object. Any failed check fails the document (`document_render_failed`); nothing is stored for it. The API also re-checks the page count against the configured `maxDocumentPages` (the schema only caps it at the absolute 200), and maps a rejected verdict that names a code the worker may not send (`document_too_large_for_quota`, which only the API decides, or a document code on an image or video job) to `inspection_failed`.

### 4.3 Tool choice

poppler's `pdftoppm` and `pdfinfo` (Alpine's `poppler-utils`), pinned to the exact build as `ffmpeg` is (`apps/media-worker/Dockerfile:34-39`). Considered and not chosen: MuPDF's `mutool` (AGPL, and no smaller attack surface); `sharp`'s own PDF loader (the prebuilt libvips in `sharp` has no PDF support); rendering with PDF.js in the player (decision B, option c). poppler is GPL; it runs as an unmodified program on TINNOX's server and is not distributed to customers. poppler has no JavaScript engine, so a PDF's scripts never run; it opens no network connection and does not follow links or open embedded files.

Fonts: a PDF that does not embed a font is drawn with a substitute from fonts added to the worker image (it has none today; step 2 adds a pinned font package with Latin and CJK coverage). Such a page may look different from the author's screen; the Documents page shows every page so the member sees exactly what the screens will show.

## 5. Trust

### 5.1 What changes

Today a takeover of the worker (through `sharp` in its process, or `ffprobe`, which can leave a process running after its job) can forge verdicts and thumbnails and read every file waiting in the inbox, of every organisation; but screens only ever show bytes the API copied from the upload itself. With documents, **screens show images the worker made.** Without a change to the worker, a takeover through **any** upload of any organisation (an image, a video or a PDF) could overwrite the page files of another organisation's document before the API reads them, and so put its own images on another organisation's screens. The API's owner check cannot tell the worker's processes apart: they share one user. Confining only `pdftoppm` does not close this.

### 5.2 The control (decision E, option a)

The worker becomes a parent that parses nothing a customer sent. For each job it starts **one child per job**, which runs every parser of that job (`file-type`, `sharp`, `ffprobe`, `pdfinfo`, `pdftoppm`) and is confined before it reads anything, by a small helper that runs first in the child:

- **No writable directory.** Landlock lets the child read its one input file and its programs, and write nothing. Its output is a pipe to the parent (4.1). With nothing writable, Landlock's first version (ABI 1) gives the guarantee, so the server's current kernel suffices; truncation, which ABI 1 does not cover, is closed by the filter below (Michael, 2026-12-10).
- **A seccomp filter**, with an architecture check, denying what Landlock does not mediate: `setsid` and `setpgid` (the child stays in the process group the parent made for it, so the group kill at the end of a job reaches everything it started); `kill`, `tkill` and `tgkill` except to pid 0 (its own group), and `pidfd_open`, `pidfd_send_signal`, `rt_sigqueueinfo` and `rt_tgsigqueueinfo`; `ptrace`, `process_vm_readv` and `process_vm_writev`; `io_uring_setup` (io_uring would bypass the filter); the `chmod`, `chown` and `setxattr` families with `fchmodat2`; `truncate` and `utimensat`; `inotify_init` and `inotify_init1`; and `prlimit64`, `setpriority` and `sched_setaffinity` on any process but itself.
- **A clean start.** The helper closes every inherited descriptor but the input and the output pipe, and clears the environment, before it confines and runs the parser.
- **A self-test at start-up**, in place of a version check: the worker starts a confined probe that tries to open another inbox file, write to the outbox, truncate a file, change a mode, and signal and trace the parent. If any of these succeeds, confinement does not hold on this host. Reading `/sys/kernel/security/lsm` is not used: it is usually not mounted in a container.
- **What the parent does**: reads the job's spec (a schema), reads the child's pipe (framed and capped, 4.1), writes pages and verdicts outside the child's reach, and kills the child's group when the job ends or times out. It loads no image library.

**No mixed mode.** The API accepts `application/pdf` only when an operator has switched documents on for the environment (`MEDIA_DOCUMENTS_ENABLED`), after step 2's checks have passed on that host. With documents on, a worker whose self-test fails refuses every job, images and videos included, because an unconfined worker taken over through an image could write another organisation's pages. A confinement that fails for one job fails that job; it never falls back to running it unconfined. With documents off, the worker still confines when it can, and an unconfined worker inspects images and videos as today, under the existing thumbnail shortcut.

This is the "per-job worker that sees only one job's files" the thumbnail shortcut names (`pipeline.ts:609`), so with confinement in force it closes that shortcut for every kind, not only documents.

### 5.3 Threats and controls

| Threat | Control | Residual |
|---|---|---|
| A crafted file exhausts memory or time | The container's 768 MB and one CPU; the child's timeout; the page limit; the two-attempt rule (`apps/media-worker/src/attempts.ts`) rejects a file that kills the worker twice | One worker: a slow document delays the uploads queued behind it, up to 120 s |
| A takeover of any parser writes another organisation's pages | 5.2: each job's parsers are confined, with nothing writable; pages and verdicts are written by the parent, from capped frames, with the job id from the spec; with documents on, no job runs unconfined | A takeover of the parent itself, which parses only the spec, the frame lengths, the result message (a schema) and the JPEG marker |
| A takeover of any parser reads other organisations' uploads | 5.2: the child can open only its own input | As above |
| A takeover stalls the worker for everyone | The child's timeout and the group kill; signals to the parent denied by the filter; the child's `oom_score_adj` set high, so the kernel kills the child before the parent; the API fails late jobs (4.1) | **Accepted residual, to register in step 2:** a child shares the container's 768 MB, one CPU and `pids_limit` with the parent and the next jobs, so it can slow or starve them until its timeout. Availability across organisations, not integrity. A 6.12 host kernel (Landlock ABI 6, signal scoping) narrows it further. The container is not restarted when unhealthy (`compose.yml:102-107`) |
| A page shows something the PDF does not contain | Only through a takeover of that job's child, so only on the uploader's own document, which the uploader could have drawn anyway | None beyond the organisation's own content |
| A script, link, form or attachment in the PDF acts | poppler runs no scripts and follows nothing; the player receives JPEG files only | None |
| A page image is a decoder attack on the player | The API checks each file is a JPEG within its size cap | As for any uploaded JPEG: the child, which a crafted PDF could control, encodes the page (Michael, 2026-12-10), so a page is trusted no more than an uploaded image |

**Unverified pending runtime:** that the server's kernel has Landlock enabled at all (Amazon Linux 2023's 6.1 kernel supports ABI 2, more than the ABI 1 this needs); that Docker's default seccomp profile on that host lets the Landlock calls through; that Landlock refuses `ptrace` of a process outside the child's domain, as the kernel documents; that poppler needs no writable directory (no temporary files) when it writes to standard output; and which helper to use (a short C program built in the worker's Dockerfile, or an existing tool if Alpine packages one). Step 2 checks all of them on the test server, through the self-test, before documents are switched on. If Landlock is not enabled on the host, documents stay off and the choice comes back to Michael.

### 5.4 Step 2 as built (2026-12-10)

Built by Fable, reviewed by Opus. Every statement here was run, on Docker 29 (arm64, kernel 7.0, Landlock ABI 8) under the worker's compose isolation, unless it says otherwise.

**The helper.** `tinnox-confine`, a C program of this repository (`apps/media-worker/confine/confine.c`), built static in the worker's Dockerfile with a pinned compiler, C library and kernel headers; Alpine packages no tool that does all of it. In order: close every descriptor but 0, 1 and 2; `oom_score_adj` 1000 and no core dumps; `no_new_privs`; Landlock; the seccomp filter; `execve` with an empty environment. A step that fails ends the child: there is no less-confined mode in the helper.

- **Landlock.** Every file-system right of the kernel's Landlock version is handled, and the rules are: read the job's file (the descriptor the parent opened, given as standard input); read and execute `/usr` and `/lib`; read the worker's source, `/etc/fonts`, the font cache and `/etc/ssl/openssl.cnf` (Node refuses to start when it may not read it). `/tmp`, `/proc`, `/dev` and the job directory are not there at all. Version 1 gives the guarantee; where the kernel has more, the helper also handles truncation (3), TCP (4), device ioctl (5), and signals and abstract unix sockets outside the domain (6).
- **The filter denies more than section 5.2 lists**, each because Landlock version 1 does not mediate it and a taken-over parser could otherwise reach past its job: `fcntl` `F_SETOWN`, `F_SETOWN_EX`, `F_SETSIG` and the `FIOSETOWN` and `SIOCSPGRP` ioctls (the kernel would send a signal, any signal, to a process the child names: the parent); System V IPC, POSIX message queues and kernel keys (they outlive the job's processes, and shared memory would hold the container's memory after the group kill); `sched_setscheduler`, `sched_setparam`, `sched_setattr` and `ioprio_set` on another process; `pidfd_getfd`, `kcmp`, `process_madvise`, `move_pages`, `migrate_pages`; `fanotify`; `unshare`, `setns` and `clone` with a namespace flag or with `CLONE_PARENT` (`clone3` answers "no such call"). `CLONE_PARENT` was the review's finding: a process made that way is the worker's own child, the group kill leaves it a zombie that neither the worker nor the container's init reaps, and each holds a place under the container's 128 processes until a restart, so a few uploads could have stopped the worker for everybody for good; `bpf`, `perf_event_open`, `userfaultfd`; and every socket but a unix one (Node gives a program its pipes as a unix socket pair). `ftruncate`, `fchmod` and `fchown` are denied with their path forms. An architecture other than the build's ends the process; on x86-64 the x32 numbers are refused.
- **Inside the child** nothing can be killed singly (signals go only to the whole group), so the parsers run with an output cap and no timeout of their own; the parent's timeout and group kill end them. A tool's standard input is the job's file, because the child cannot open `/dev/null`.

**The self-test** (`apps/media-worker/src/selftest.ts`; `node main.ts --self-test` runs it alone). First a control: the helper's probe runs bare and does to scratch files what a taken-over parser would do to another job's (read, write, truncate, change a mode and a time, create, remove), and to the parent and the container what the worker's own rights allow (signal 0, a pidfd, `F_SETOWN`, its limits, priority, affinity and scheduling, leaving the session, a `CLONE_PARENT` process, inotify, sockets, shared memory); all must succeed, which shows the probe can tell a success from a refusal on this host. Then the same probe as a job's child is started: it must read its one input, be refused the rest with the error of the layer that refuses (EACCES from Landlock, EPERM from the filter), and also be refused what has no control because a host may refuse it to anyone (tracing the parent, reading its memory, io_uring, `unshare`, a message queue, an owner or attribute change, `ftruncate`, the `FIOSETOWN` ioctl), and find neither the descriptor nor the environment variable the parent leaks to it on purpose. Then the real child inspects a 1 x 1 PNG and a one-page PDF of the worker's own, confined. `--landlock-abi=1` holds the helper to Landlock's first version, so a newer kernel can show that version 1 with the filter is enough: it passes so. Taking the filter out of the helper, or Landlock, or one filter line (`truncate` at version 1; `kill`; `CLONE_PARENT`), or the descriptor close, or the empty environment, each makes the self-test fail, naming the attempt that succeeded (run by hand on 2026-12-10; not a CI check, since each needs its own image).

**Modes** (`modeFor`). Documents on: confined only when the probe and both canaries pass; otherwise every job is refused (`inspection_failed`, "The media worker cannot confine its parsers on this server, so it inspects no file."), with no child started. Documents off: confined when the probe and the image canary pass, else each job's child runs plain; a PDF is refused `unsupported_type`, unrendered, in both.

**The parent** (`apps/media-worker/src/worker.ts`, `apps/media-worker/src/collect.ts`, `apps/media-worker/src/frames.ts`). Frames are one byte of type, four of length, then the bytes: `D` (a document begins), `P` (a page), `T` (a thumbnail), `R` (the result), capped at 0, 8 MiB, 512 KiB and 64 KiB before a byte of the frame is taken. Pages go to `outbox/<id>.pages.tmp/` as they arrive and the folder is renamed to `outbox/<id>.pages/` only for an accepted document, before the verdict; any violation removes it. A violation after a `D` frame is `document_render_failed`, before one `inspection_failed`; nothing a violating child sent reaches the verdict. A job whose time is up is `inspection_timeout`, its group is killed and **the worker goes on** (it used to exit and be restarted). The liveness file is touched by a timer, so a two-minute job does not make the worker look dead.

**Choices made in the build, for review:**

- A file `pdfinfo` cannot open, other than for a password, is `corrupt` (4.1 names no code for it); a page that fails to render, and an extreme strip, are `document_render_failed`.
- `pdftoppm` is given `-cropbox`: it renders the page a reader shows, which is also the size `pdfinfo` reports and the strip rule judges. Without it poppler renders the media box, and what an author cropped away (bleed, printer's marks) would be on the screen. Found by the review.
- A child that dies takes only its job (`inspection_failed`, or `document_render_failed` after a `D` frame), with no second attempt: the two-attempt rule now covers only the parent's own death.
- The pages folder is mode `0777`: it belongs to the worker's user, and the API, another user, must be able to remove the pages it has stored (step 4). Only the two containers mount the job directory, and a confined child can write nowhere.
- Fonts: `font-liberation` (Latin, Greek, Cyrillic, with the metrics of Helvetica, Times and Courier) and `font-wqy-zenhei` (Chinese, Japanese, Korean), 20 MiB together, with `poppler-data` for CJK character maps. `font-noto-cjk` draws CJK better and is 88 MiB.
- `MEDIA_JOB_MAX_TIMEOUT_MS` (120 s) is in the contracts: the worker's ceiling, and the timeout the API writes into a PDF's job (by the file's first bytes; it reaches no job until step 4 lets PDF in).
- `MEDIA_DOCUMENTS_ENABLED` reaches the worker from one setting: on a server, `MEDIA_DOCUMENTS_ENABLED=true` among the API's parameters, which `infra/deploy/release.sh` hands to the worker's compose service; anything else is off. Step 4 makes the API read the same setting.

**Measured (4.1).** `node scripts/measure-documents.ts`, 50 pages a document, the worker's limits (768 MB, one CPU), an Apple M-series host:

| Document | In all | A page | Pages stored |
|---|---|---|---|
| Text, A4 portrait, 44 lines a page | 9.5 s | 0.19 s | 61 MB (1.23 MB a page) |
| Slides, 16:9, vector shapes and text | 11.6 s | 0.23 s | 24 MB (0.47 MB a page) |
| Photo brochure, A4 landscape, a 2400 x 1600 photograph a page | 20.5 s | 0.41 s | 61 MB (1.21 MB a page) |

So 50 pages fit the 120 s ceiling with room for a host several times slower, and decision C's limit stands. The server's own time is not measured: step 7 reads it from the deployed worker's log (`ms` of `job_accepted`). An image's job now takes about 0.35 s, the cost of starting a confined child. A page of text is 1.2 MB, as 8 derived. `pdftoppm` renders a letter page 2968 px wide where the exact figure is 2967.3: the child brings the longer side to exactly 3840 and keeps the other in proportion.

**The review** (Opus, 2026-12-10, on the first three commits). Two findings, both fixed: `CLONE_PARENT` (High: availability lost past the job's timeout, above) and the media box rendered where the crop box is shown (Medium). Its observations, answered: the self-test now tries the filter rules it did not (`F_SETOWN_EX`, `F_SETSIG`, `FIOSETOWN`, an owner and an attribute change, `ftruncate`, `unshare`, netlink, a message queue, scheduling) and has a control for each attempt a host allows; a confined child can still `stat` a path it already knows and lock its own input, which reveals nothing (it cannot list the job directory, and job ids are random); the pages folder's mode is the choice above; and the helper now forbids core dumps, since a core is the job's file in memory and where it goes is the host's choice.

**Section 5.3's "unverified pending runtime", now:**

| Item | Status |
|---|---|
| Docker's default seccomp profile lets the Landlock calls through | Verified on Docker 29; CI's Docker is checked by `tests/integration/media-worker-documents.test.ts`, which fails where the self-test fails |
| Landlock refuses `ptrace` of a process outside the domain | The probe's trace and memory-read attempts are refused; the filter refuses them too, and with the filter taken out they are still refused |
| poppler needs no writable directory when it writes to standard output | Verified: the document canary and every PDF of the tests render with nothing writable. The font cache had to be built into the image with whole-second folder times, or fontconfig discards it and tries to write one |
| Which helper | `tinnox-confine`, above |
| The server's kernel has Landlock enabled | Seen on the test server on 2026-12-10, read through Systems Manager and changing nothing: Amazon Linux 2023, kernel 6.18.62 (aarch64), `landlock` in `/sys/kernel/security/lsm`, Docker 25.0.18 with its built-in seccomp profile. 6.18 is newer than the 6.1 this design assumed: its Landlock also scopes signals (version 6 and later), which the helper uses |
| **The self-test on the test server** | **Not run yet.** It needs this step's worker image on the server, which arrives with the first release that carries it. Documents are off in that release, so nothing changes for uploads; the worker logs `selftest_passed` or `selftest_failed` when it starts, and `docker exec` of `node apps/media-worker/src/main.ts --self-test` in the worker's container repeats it under the same isolation (the pull request of step 2 gives the commands). Until it has passed there, `MEDIA_DOCUMENTS_ENABLED` stays unset |

## 6. Publishing

- **The item.** A playlist item of kind `document` (`PLAYLIST_ITEM_KINDS` gains it) with a time per page (default 10 s, within the image item's limits, `minImageItemDurationMs` to `maxImageItemDurationMs`), a fit (`contain` by default: a portrait page on a landscape screen keeps its margins), and optional exceptions by page number: a page's own time, or 0 to skip it (decision B, as Yodeck has them, `docs/research/round2/AV3-media-playlists.md:45`). An item that skips every page is refused. The exceptions belong to the playlist item, not the document, so one document can play differently in two playlists.
- **Expanding.** At publish the document item becomes one image asset per page not skipped, in page order, each with its own time (the page's exception or the item's time) and the item's fit, and its page row's id, bytes and hash. A manifest built this way is a manifest the player already reads.
- **The 200 limit.** Expanded pages count towards the browser route's `maxItems` (200), which is checked at publish over the whole schedule or layout and answers `too_many_items` (`capability.ts:68`, `sources.ts:49-50`). Its message gains "a document counts once per page". The playlist editor shows the expanded count, so a member sees it before publishing. The manifest's own ceiling (500) is not reached.
- **Shuffle.** A shuffled zone shuffles its assets (`manifest.ts:147`), which would scatter a document's pages. A playlist that holds a document cannot be shuffled, and a document cannot be added to a shuffled playlist; both refused with a plain message. Keeping pages together while shuffling would need a player change.
- **Availability.** A document's window applies to all its pages; the existing rules read it from the document.
- **Layouts, schedules, emergency messages.** A document item is allowed wherever an image item is. An emergency message stays text only (DEC-40).
- **Old players and the Linux device.** Nothing changes for them: they download and show JPEG assets. No player release, no heartbeat version.

### 6.1 Play records (CMS-16)

A page is a media row, so its records arrive as any image's, and the report shows it by its row's name ("Brochure.pdf, page 3"). The summary adding a document's pages together is one join on `document_id`, made in the report queries after CMS-16's steps 3 and 4 are merged (build step 5).

## 7. The portal

- **Upload.** The Upload tab accepts PDF with the other types; the type is still decided on the server. The planned Document tab of Add media is removed: there is no separate path.
- **Documents page** (`/media/documents`, Planned today): the documents, with page count, size, status and the first page as thumbnail. Opening one shows every page in a strip (3.3), its size and its window, with the same actions as an image (rename, move, tag, window, download the original PDF, delete).
- **All media.** Lists documents, never pages. The type filter gains "Documents".
- **Playlist editor.** A document item shows its page count and "12 pages × 10 s = 2 min"; the time field reads "Time per page". A "Pages" panel lists the pages with a thumbnail each, where a page gets its own time or is skipped (time 0), and the total follows. The editor shows the expanded count when a playlist has documents, and the shuffle switch explains why it is off.
- **States.** Processing ("Converting 12 pages"), ready, failed with the reason in plain words (`MEDIA_ERROR_MESSAGES` gains `document_encrypted`: "This PDF is protected with a password. Save it without a password and upload it again."; `document_too_many_pages`: "This PDF has more than 50 pages. Split it into shorter documents."; `document_render_failed`: "A page of this PDF could not be converted. Export the PDF again and upload it."; and `document_too_large_for_quota`: "The pages of this PDF would take the organisation over its storage limit. Delete unused media first.").
- Role rules: as for images (Editor and up upload and change; Viewer sees). No new permission key.

## 8. Limits, storage and audit

| Limit | Value | Why |
|---|---|---|
| `maxDocumentPages` | 50 (decision C) | A document is something read on a sign; 50 pages at 10 s is 8 minutes. Leaves room under the 200 per schedule or layout |
| Upload size | The existing `maxUploadBytes` (200 MB) | No separate limit needed |
| Render size | Longer side 3840 px (decision D) | Sharp on a 4K screen; a landscape page on a 1080p screen is scaled down by the player, as any image is |
| Document job timeout | 120 s (the worker's ceiling), with the API's queue deadline summed per job (4.1) | Measured in step 2 |
| Page file cap | 8 MiB | Section 4.2 |

- **Storage.** Pages are stored and count against the organisation's quota, with the original PDF. A typical 12-page text PDF of 1 MB adds about 12 to 20 MB of pages (derived: 1 to 1.5 MB a page at 3840 px, quality 90). The quota check before upload cannot know the page bytes; the verdict fails the document with `document_too_large_for_quota` (a new `MediaErrorCode`) if the pages would take the organisation over its quota, and nothing is stored.
- **Audit.** No new action. `media.upload` and `media.validate` cover the document; the page rows are inserted by the same change as the document's verdict, and deleted by the same change as the document. A judgment for review: this is one change touching many rows, not the RES-04 shape (one audit row for two changes), so one row is right; its detail says how many pages, `pageCount` on `media.validate` and `media.delete`, a number, never content.

## 9. Build plan

Models: Sonnet for routine, Opus for ordinary, Fable for hard or security-critical; the reviewer is never the builder's model. Starts after CMS-16's open pull requests are merged, except steps 1 and 2, which touch none of their files.

| # | Step | Needs | Touches the player | Security-critical | Build / review |
|---|---|---|---|---|---|
| 1 | Contracts: `document` kind and MIME (library enums only; the manifest's stay frozen), page fields, the verdict's page list, error codes and messages, the limits, the playlist item kind with time per page and per-page exceptions | - | No | Yes (worker-API contract) | Opus / Fable |
| 2 | Worker: the per-job confined child for every parser (5.2): the helper (no writable directory, the seccomp filter, a clean start), the start-up self-test and its run on the test server (5.3), pipes with framed and capped output, the parent with no image library; `poppler-utils` and a font package pinned; one page at a time to standard output, normalised to 3840 px, encoded with a thumbnail in the child; `MEDIA_DOCUMENTS_ENABLED`, and refusing every job when it is on and the self-test fails; the API queue's summed deadlines; the timing measurement (4.1); a corpus of crafted PDFs (encrypted, 51 pages, an extreme strip page, a decompression bomb, a broken file) and of hostile child output (oversize frames, a wrong job id, a non-JPEG page) in the worker's tests; the availability residual registered | 1 | No | **Yes** | Fable / Opus |
| 3 | Migration: `kind` and `mime_type` checks, `document_id`, `page_number`, `page_count`, the "is page" column and the foreign key from `playlist_item`, constraints, the composite foreign key; catalogue snapshot; `db/upgrade-tests.json` | 1 | No | Yes | Opus / Fable |
| 4 | API: the verdict's pages checked and stored (4.2), the quota check, page rows inserted with the verdict, every path of 3.3 (lists, item refusal, 404 on page ids, the page route, usage, delete with pages); cross-org and roles cases | 1 to 3 | No | Yes (tenant, untrusted worker output) | Fable / Opus |
| 5 | Publishing and report: expand document items, the count towards `maxItems`, shuffle refused, availability from the document; the report's join (6.1) | 4; CMS-16 steps 3 and 4 merged | No | No | Opus / Opus |
| 6 | Portal: Upload accepts PDF, Documents page, the page strip, the playlist editor, the states and messages, route manifest and a11y scans | 1; 4 to integrate | No | No | Opus / Opus (frontend round), Sonnet for wording and fixtures |
| 7 | End to end: upload a PDF, publish it, see its pages on the simulator and on the Pi; the crafted PDFs through the deployed worker | 2 to 6 | Runs it | Yes (the proof) | Opus / Fable |

Steps 1 and 2 can start now; 3 after 1; 4 after 2 and 3; 5 and 6 after 4. Release order: the worker and API (steps 2 to 4) go out before the portal accepts PDF uploads; until then the API refuses `application/pdf` with `unsupported_type`, as today.

## 10. Decisions for Michael

Answered by Michael on 2026-12-09 ("Yes, follow your recommendations", after the recommendations and a comparison with Yodeck): **option a for every letter**, recorded as DEC-43. B is widened by per-page times and skipped pages, which Yodeck has; Yodeck's conversion of Word, Excel and PowerPoint to PDF is not taken (it needs LibreOffice in the worker; "Save as PDF" covers it). The recommended option is first in every row; the options not chosen are kept as the record of what was considered.

| | Question | Options | Recommended | What the recommendation costs |
|---|---|---|---|---|
| A | Audio | a) Not now: Audio stays Planned, a card when a customer needs sound. b) Video sound only, per zone. c) Audio files, background audio and video sound. | **a.** Out of scope by assumption A7, no tender asks, most installed screens have no speakers, and b or c needs a manifest version and a Linux image release. | CMS-17 delivers PDF only. A customer who needs sound waits for a new card. |
| B | How a document plays | a) One playlist item; pages become images at upload and are expanded at publish; players unchanged; per-page times and skipped pages on the item. b) The upload makes one image per page in a folder; no document item. c) The player renders the PDF itself (PDF.js). | **a.** One item to manage, and no player release. | Page rows in the media table, and every media path of 3.3 taught about them. b is smaller to build, but a 30-page update means 30 items to replace. c puts a PDF parser on every screen and needs a release of every player. |
| C | Page limit | a) 50. b) 20. c) 200. | **a.** Leaves room under the 200 per schedule or layout; measured in step 2. | A longer PDF must be split. |
| D | Page images | a) Longer side 3840 px, JPEG quality 90, full chroma, made once. b) PNG at the same size. c) Rendered per display canvas at publish, as the MVP spec's section 15 says ("at canvas size"). | **a.** One set of pages for every screen; sharp text on 4K. It departs from the spec's "at canvas size", which this row would amend. | About 1 to 1.5 MB a page. b is sharper on text but several times larger for photos, on every download to every screen. c makes the worker part of publishing. |
| E | Confining the worker | a) One confined child per job for every parser, with no writable directory, Landlock (any ABI) and a seccomp filter, checked by a self-test at start-up; documents switched on per environment only after that check, and with them on, no job runs unconfined. b) Confine only `pdfinfo` and `pdftoppm`, and register the residual that a takeover through an image or video upload can forge another organisation's pages. c) No confinement for the pilot: register that residual for every kind, with an owner and a review date. d) A separate container per job. | **a.** It is the only option that stops one organisation's upload from changing what another's screens show, and it also closes the thumbnail shortcut. Revised 2026-12-10 after Fable's review: Michael accepted ABI 1 with the filter (no newer kernel needed) and the child encoding the pages. | The worker's process structure is rewritten (step 2, the largest step), and an availability residual stays (5.3). d needs something that can start containers, which means Docker's socket, root on the host: not recommended. |

## 11. Register entry

DEC-43 in `docs/decisions-2026-11.md`, added 2026-12-09. The MVP spec's section 15 Documents row is amended for decision D.
