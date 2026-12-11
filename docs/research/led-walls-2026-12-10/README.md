# LED video walls: research of 10 December 2026

Working notes behind `docs/led-wall-design-note.md`, kept as they were written on 10 December 2026, before the MCTRL300 bench (`docs/hardware-test-mctrl300-round-1.md`). Where the bench has since shown otherwise, the design note wins. `file:line` references are to `main` as of 10 December 2026.

| File | What it is |
|---|---|
| [`code-audit.md`](code-audit.md) | The chain from portal to Pi, step by step, with what is built and the gaps |
| [`market-and-yodeck.md`](market-and-yodeck.md) | How Yodeck and fourteen other signage products handle LED walls and custom sizes, with sources |
| [`advisor-review.md`](advisor-review.md) | An independent review (Fable) of the audit and the market research, and the order it recommends |
| [`controller-specs.md`](controller-specs.md) | NovaStar TB40, TB50, MCTRL300 and the Huidu families from their datasheets, and the order to test them |
| [`tb50-with-pi5.md`](tb50-with-pi5.md) | Whether a TB50 works with a Pi 5 and a PC monitor on the bench |
| [`review-2026-12-11.md`](review-2026-12-11.md) | Added 11 December, after the bench: Fable 5.2's re-check of decisions A to G, and the existing modules each build item (and HDMI-CEC) would extend, each module map re-checked against the code |
| [`complexity-review-2026-12-11.md`](complexity-review-2026-12-11.md) | Added 11 December: is the plan too complex? A Fable 5.2 minimal plan from scratch, a Fable 5.2 critic, a defender, a code fact-check and a Fable 5.2 judge. Its verdict, taken by the owner, cut CMS-85 to CMS-90 down to four small cards and amended DEC-46 |

What the bench changed: the 10 December notes expected the box to take 1920 × 1080 and treated forcing custom modes from the Pi as unproven. The MCTRL300 offered 1440 × 900 only, and accepted a 1376 × 774 mode set at the Pi (MC-02, MC-10b). The standard frame plus a content rectangle lands where it is set in the Pi's output; the proposed 1:1 placement is still needed so that a mode change fails safe. The complexity review then made it a player rule on the content rectangle, with no screen type and no new manifest version.
