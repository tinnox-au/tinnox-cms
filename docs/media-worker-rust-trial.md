# A Rust trial for the media worker: is it worth doing?

Date: 2026-12-27. Card: CMS-189. Status: **ANSWERED** on 27 December 2026: Michael chose to try option B (CMS-205). Section 7 has what it gave, and corrects sections 2, 3 and 5 where the trial showed something else; they are kept as written before it. The Rust trial is not approved.

The idea: a small program in Rust that reads the headers of an uploaded MP4, run beside `ffprobe` until both give the same verdicts, and perhaps instead of it later. Rust rules out the memory errors behind many of ffmpeg's flaws.

## 1. Recommendation

**Do not start the Rust trial now. Try a smaller `ffprobe` instead (option B).** It takes out all but one of the decoders an upload can reach and most of the installed packages, with no new language and hardly a change for people who upload files. It does not take out all of it: ffmpeg's MP4 reader and its H.264 code stay, and the sandbox contains them. So it lowers the risk less than the numbers suggest; what it mostly buys is far less code to install and follow.

Three reasons:

1. **The hardening took most of the reason away.** Every parser of an upload runs in a sandbox, and the worker refuses all files when the sandbox does not work. A crafted video that takes over `ffprobe` can today give a false verdict on its own file, and hold up the queue for up to 30 seconds, again with each further upload (residual RES-124). To reach another organisation's files it would also have to break out through the server's kernel, or through the worker's parent process, which reads only checked messages of limited size.
2. **Rust is not the only safe language here.** The job already runs in Node, which rules out the same errors. Headers are small, so speed is no reason either. A reader of our own could be written in TypeScript, with the tools, checks and reviewers we have.
3. **Another language costs something every week**, for one small program: its own compiler, updates, checks and reviewer. As far as I know, nobody at TINNOX is named as able to review Rust. That is already so for the small C program that sets up the sandbox, and I would not add a second case.

**The best case for Rust** is this: every uploaded video goes through ffmpeg's MP4 reader, and that is exactly what option B leaves. It is also the part of ffmpeg corrected most often this year (about 50 of some 1,500 changes in versions 8.1.1 to 8.1.4; not all are security fixes). Only a reader of our own, in Rust or TypeScript, takes it out. I still advise against it now, because the sandbox holds that reader, and because a mistake in our own reader refuses customers' good files.

## 2. What there is today

`ffprobe`, a part of ffmpeg, is the program that reads an uploaded video. A *decoder* is the piece of code that turns one kind of stored video or sound back into pictures or sound. `ffprobe` may use its MP4 reader only, and open 97 decoders: H.264, 90 for sound, and a few for subtitles and cover pictures (`PROBE_DECODERS` in `apps/media-worker/src/video.ts`).

Measured on the worker's image of 26 December 2026:

| | |
|---|---|
| Alpine packages in the image | 130 |
| Packages that are there only because of ffmpeg | 96 |
| Shared libraries `ffprobe` loads | 115, together about 95 MB |
| Decoders in the image's ffmpeg | 528 |

So much code is installed to answer a few questions: is it one H.264 video, how large, how long, is it complete, does it have sound. The weekly image scan knows only the ffmpeg flaws that Alpine lists as fixed, so for the rest a person reads ffmpeg's list of changes.

Two parsers stay whatever is chosen here: `sharp` for images and poppler for PDFs.

## 3. The options

| | A. Leave it | B. A smaller `ffprobe` | C. A reader in Rust | D. A reader in TypeScript |
|---|---|---|---|---|
| What it is | As today | Built from ffmpeg's signed source with only the MP4 reader and H.264, as the Dockerfile builds poppler | Our own program, first beside `ffprobe`, later instead of it | The same reader, in the worker's own language |
| Code a crafted video could take over | ffmpeg's MP4 reader, 97 decoders, the parsers of many formats | ffmpeg's MP4 reader and its H.264 code | None in our reader | None in our reader |
| Packages it takes out | 0 | up to 96 | up to 96, only once it replaces `ffprobe` | as C |
| Verdicts for uploaders | As today | The same program gives them. At least two kinds of file refused today would be accepted (below) | Every rule rebuilt, so every difference is a file wrongly refused or accepted | as C |
| New tools | None | `make`, and perhaps `nasm`, in the build step only | Compiler, package checks, code scan, formatter, linter | None |
| Upkeep | Read ffmpeg's changes. The build stops when Alpine replaces its ffmpeg, which reminds us | Read ffmpeg's changes and raise the version ourselves. Nothing reminds us, and the weekly scan would no longer say anything about ffmpeg | Our own code, for as long as MP4 files have new variants | as C |

**Why B refuses no file for its sound.** `ffprobe` gives up on a file when it may not open a decoder, or cannot, and skips the track when it does not *have* the decoder (`fftools/ffprobe.c` of ffmpeg 8.1.4; seen in today's image with a sound it has no decoder for). So with B the 90 sound decoders can go, and a file with any old sound is still accepted. That would also settle the open question about the old audio decoders.

**At least two kinds of file refused today would be accepted:** videos with unusual chapter pictures (refused since pull request 365), and videos whose sound has a damaged header. Our screens play videos without sound, so the second should do no harm, but nobody has tested how the player takes such a file. That test comes before the change is merged. A file with a second video track in another format would still be refused, with a different message.

**B is not built or tried yet.** Its first step would be to build it, with the same protections the compiler gives Alpine's own package, and compare its verdicts with today's on the sample files. It has to be able to open older files with a compressed index too (ffmpeg needs zlib for that). If a verdict differs in a way you do not want, it stops there and nothing changes.

**Can the weekly scan still help with B?** Only with much work by hand. For poppler it uses Debian's list of flaws, with 8 of them sorted by us. For ffmpeg 8.1.4 that list names 291, most of them already fixed in that version, and somebody would have to sort them all.

**What could undo C and D.** The backlog has still pictures of videos and converted copies for players (C3 in `docs/implementation-backlog.md`). Both need ffmpeg to open and decode the upload: one picture for a still, the whole video for a copy. Once they are built, ffmpeg reads every video again and a reader of our own saves little. B would have to grow for both: a still needs ffmpeg's main program and a picture encoder, a copy a video encoder.

**When to look at Rust again:** when TINNOX has someone who reviews Rust, and either a flaw is found that an upload can reach in what B leaves, or a second part of the system needs Rust as well. If only a reader of our own is wanted, start with D. I have not checked whether the TypeScript readers on npm (`mediabunny`, `mp4box`) give every fact a verdict needs.

## 4. If you want the Rust trial anyway

You can skip this section unless you choose option C. It is written for whoever would build it.

### 4.1 What it would be

- **One small program** that gets the file as its standard input and prints plain facts, a line each: the tracks, codec, profile, picture format, size, rotation, length, frames listed and frames present. The rules stay in TypeScript (`judgeProbe`), so both programs are judged by the same code.
- **Where it runs is a question for you** (section 5). Either way it is a separate program inside the existing sandbox, started as `ffprobe` is, and only `ffprobe`'s verdict counts. I propose test files in CI only: no customer's file reaches it, and no release depends on it. The other way is on real uploads too, beside `ffprobe`, which finds rarer files but puts the new program on the servers.
- **What it must get right**, because a verdict depends on each:

| Fact | Where it comes from in the file |
|---|---|
| Tracks, their kinds, cover pictures | The track list; covers are kept in two different ways |
| Codec | The sample description, encrypted ones included |
| Profile, 8-bit 4:2:0 | H.264's own header, which some files keep in the video data and not in the index |
| Size and rotation | The same header with its cropping, and the track's matrix |
| Length | The track's times, with its list of cuts (edit lists) |
| Whether a picture can be read | The frames themselves. `ffprobe` tries further frames when the first are damaged, and refuses the file only when it finds none it can read |
| Whether the video is complete | Every frame's position against the file's real size. `ffprobe` still counts a last frame that is cut short, so the new reader has to as well |
| Files in fragments | All of the above again, because such a file keeps its index in pieces |

My estimate, not measured, is 1,000 to 1,500 lines and about as many of tests. The stop line in 4.2 is the top of that estimate, so stopping is a likely result.

### 4.2 When it passes, and when it stops

It passes when all of these hold:

1. The same verdict, size and length as `ffprobe` on every ordinary sample file, and the same answer on whether it has sound. The 185 files compared for pull request 365 were made on one computer, so they would first have to be made by `apps/api/test-fixtures/generate.mjs`.
2. On 10,000 damaged copies (cut short, sizes changed, bytes changed, always the same ones), none that it accepts and `ffprobe` refuses, unless the reason is written down and you accept it.
3. No crash, and no file that takes longer or more memory than with `ffprobe`.

It stops, with a short report, when it needs more packages than you allowed, when it passes 1,500 lines, or when a difference cannot be explained. A trial that passes proves that a replacement is possible. It does not decide on one.

### 4.3 What must exist before the first line of Rust is merged

| Needed | How | Today |
|---|---|---|
| Exact compiler version | A toolchain file with the full version (1.101.0 is current), and the official `rust` image by digest in a build step. Dependabot reads both | Nothing |
| Locked, offline builds | A committed `Cargo.lock`; `cargo build --release --locked --offline` | Nothing |
| A limit on packages | I propose none in the program itself (section 5), with a test that reads `Cargo.lock`. There are active ones (`mp4-atom`, `re_mp4`, `h264-reader`); the reason for none is that each is more code from outside, with packages of its own, to follow for a few header fields. | Nothing |
| Known flaws and licences of packages | `cargo-deny` and `cargo-audit` in CI, both at an exact version. Both read the same list of flaws; `cargo-deny` also checks licences and sources | Nothing |
| Updates | Entries for Cargo and the toolchain in `.github/dependabot.yml` | npm, Docker and GitHub Actions |
| Code scan | CodeQL reads Rust (editions 2021 and 2024) without a build: one more language in `.github/workflows/worker-scan.yml` | TypeScript, JavaScript and the C helper |
| No unsafe code of ours | `#![forbid(unsafe_code)]`, which the compiler enforces, and a test that the line is there. Rust's own library still contains some | Nothing |
| Safe failure | The program stops at the first number or position that does not fit (overflow checks on; Rust's linter, Clippy, refuses unchecked access). A crash then refuses the file as damaged | The same for `ffprobe` |
| Our own checks | `check:shortcuts` must learn `.rs` (it does not read the C file either). Prettier and ESLint do not read Rust: `cargo fmt` and Clippy take their place. The secret scan reads every file already | Nothing for `.rs` |
| Review rules | `AGENTS.md` has 16 bytes left before its limit. A rule for Rust is either a check, or a sentence that replaces another one | Full |
| **Someone who reviews Rust** | A named person. Models can review as well, as they did for the C helper, but someone at TINNOX has to be able to repair it | **Nobody named** |

### 4.4 The decision it needs

D1 in `docs/prototype-m0.md` says the repository is npm workspaces in TypeScript. A trial would need a decision such as this, in your words:

> D1 is amended for one trial. The media worker may have one Rust program, which reads MP4 and H.264 headers and runs beside `ffprobe` (where: your answer to question 4), with the packages you allowed (question 5). It ends with a report. Letting its verdict count, or any other Rust in the repository, needs a new decision.

## 5. What you would decide

1. **Which option?** a) try B, the smaller `ffprobe`, as its own small pull request; b) leave it as it is (A); c) the Rust trial (C); d) a reader in TypeScript (D). I recommend a.
2. **Only if a: do you accept its two costs?** First, TINNOX looks after its own ffmpeg: nothing reminds us of a new version, so a named person has to read its list of changes, I suggest once a month. Second, the kinds of file named in section 3 would be accepted. I recommend yes to both, on two conditions: the comparison shows no other difference, and the player plays both kinds of file.
3. **Only if c: who reviews Rust?** Without a name I would not start.
4. **Only if c: where does it run?** Test files in CI only (my proposal), or on real uploads too, beside `ffprobe`. That would also use more of the memory and time that all uploads share.
5. **Only if c: how many outside packages?** None in the program itself (my proposal), or a named few. And may its tests use some, from a short list of their own?

If building any of them needs an exception to our security rules (a residual, a grant or an allow-list entry), that comes to you as a question first.

## 6. Where the facts come from

- The numbers in section 2: the image built from pull request 367. "Only because of ffmpeg" is what Alpine's package tool would remove with it.
- ffmpeg's behaviour: read in the source of version 8.1.4 and, for a track without a decoder, seen in today's image. Nothing was tried with a smaller build.
- The 291 flaws: the scan's own tool (`scripts/image-scan.sh`), asked for Debian's data on ffmpeg 8.1.4 on 27 December 2026. That most are fixed: Debian lists 226 of them as fixed in ffmpeg 9, and two reviews of pull request 367 found at least 215 of those already fixed in 8.1.4.
- The count of changes: ffmpeg's own Changelog of 8.1.1 to 8.1.4, by the name of the part that each entry starts with.
- Versions and dates of Rust, its tools and packages: rust-lang.org, crates.io and npm on 27 December 2026.

## 7. What option B gave (CMS-205)

`apps/media-worker/Dockerfile` now builds `ffprobe` from ffmpeg's signed release 8.1.4, with the MP4 reader, the H.264 decoder and its parser, a compressed index and local files. ffmpeg's reader of IAMF sound comes with the MP4 reader; it stays, because without it the verdicts of 20 damaged files change. Measured on arm64 on 27 December 2026:

| | Before | After |
|---|---|---|
| Alpine packages in the image | 130 | 34 |
| Shared libraries `ffprobe` loads | 115 | 2 |
| Decoders in the image | 528 | 1 |
| Size of the image | 510 MB | 362 MB |

**Verdicts.** Both images judged the same 4,403 files: 290 samples, 513 with the end cut off or one sound position moved, and 3,600 damaged copies. No file that both accept got another size, length or answer on sound. These differ:

| Files | Before | After |
|---|---|---|
| 27 whose sound has a damaged or missing header, or a label `ffprobe` could not follow | refused | accepted |
| 1 damaged copy with a cover picture | refused | accepted |
| 11 with AC-3 or E-AC-3 (Dolby) sound, a part of it outside the file | accepted | refused as incomplete |
| 19 | refused | refused for another reason |

Unusual chapter pictures, which section 3 expected to be accepted, are still refused. `ffprobe` calls every track a picture that another track names as its chapters, so a VP9 or AV1 video of any size and length could pass behind a small H.264 one, and Chrome played it. Both reviews found this. `judgeProbe` (`apps/media-worker/src/video.ts`) now passes over such a track only when it is JPEG, PNG or BMP.

About 160 more files, made to look for differences, showed these:

- **Damaged Dolby sound** is refused when a part in the middle lies outside the file, by as little as 10 bytes. ffmpeg's AC-3 parser hid that; screens show the picture up to there and then stand still. Clips of two seconds with this damage are accepted before and after. Michael accepted this on 27 December 2026.
- **Some damaged MP3 files** are accepted before and refused after, for the same reason: every sound part starts in the wrong place and one lies outside the file, or one part of two pieces lies partly outside it.
- **A subtitle track with a part outside the file**, beside MP3 sound, is refused before and accepted after, and plays normally.
- **Real WMA sound**, versions 1 and 2, is refused before and accepted after, and plays to the end.

**A second count.** Without sound decoders, `ffprobe` alone would also accept a file that is refused today: one with MP2 or MP3 sound or a cover picture, and one sound part outside the file. It reads on for some seconds to learn more about the track, and takes the error there for the end. On most of these files the picture stands still from that part on, and the player reports no error. So when a sound track was not read whole, the worker counts once more with hardly any look-ahead (`stopsInSound` in `apps/media-worker/src/video.ts`), and refuses the file when that count stops in the middle. Judged on all files above and about 1,110 new ones, this gives today's answer for each such file, and no healthy file is refused. PCM sound and trimmed clips are counted twice too, because their first count is short although nothing is missing. A short look-ahead for every file would refuse healthy videos whose picture starts later than their sound, and `-read_intervals 0%` every trimmed clip.

**H.264 as chapters.** An older gap is closed too: a file whose first track is H.264 of any size and length, named as the chapters of a second, small one, was accepted, and Chrome plays the first track in some of them. `judgeProbe` now counts such a track as a second video. That also refuses a healthy video with H.264 chapters, which was accepted before. None of the files above is one; all 4 made to try it are refused, and those with JPEG or PNG chapters, the usual kind, still pass. Michael chose this on 27 December 2026.

**The player.** Section 3 says that a damaged sound header "should do no harm" because screens play without sound. That is wrong for some files. Of the 28 newly accepted files in the table, Chrome played 23 to the end (one of them held its last picture for some seconds). It did not play 5: 4 with a damaged or missing sound header, and the damaged copy with a cover picture. A screen refuses the 4, keeps what it was playing and reports the error (`docs/player-protocol-v1.md`); the last one stopped after 0.7 seconds with an error. This is not new in kind: of 167 samples that were accepted before, Chrome does not play 16.

**If screens ever play sound** (CMS-242), add ffmpeg's AAC decoder back. Without it a damaged AAC header goes unnoticed. In a trial build it refused the 4 samples with one again, and changed no other verdict of the 290 samples.

**The reminder.** Section 5 says that nothing reminds us of a new version. Now the weekly scan (`scripts/image-scan.sh`) is red when ffmpeg has released a later 8.1.x. Michael reads its Changelog and makes the update, and looks now and then whether ffmpeg still maintains 8.1 (`docs/security/operations-and-release-checklist.md`, section 6).

**Not tested:** a real Raspberry Pi; the comparison on x86, where only CI builds the image and runs its tests; and real files with DV, QDesign or speech sound such as AMR (DV and QDesign samples were other files with the label changed); and recordings straight from a phone (55 files were made with Apple's own tool).
