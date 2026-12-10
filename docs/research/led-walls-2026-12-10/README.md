# LED video walls: research of 10 December 2026

Working notes behind `docs/led-wall-design-note.md`, kept as they were written on 10 December 2026, before the MCTRL300 bench (`docs/hardware-test-mctrl300-round-1.md`). Where the bench has since shown otherwise, the design note wins. `file:line` references are to `main` as of 10 December 2026.

| File | What it is |
|---|---|
| [`code-audit.md`](code-audit.md) | The chain from portal to Pi, step by step, with what is built and the gaps |
| [`market-and-yodeck.md`](market-and-yodeck.md) | How Yodeck and fourteen other signage products handle LED walls and custom sizes, with sources |
| [`advisor-review.md`](advisor-review.md) | An independent review (Fable) of the audit and the market research, and the order it recommends |
| [`controller-specs.md`](controller-specs.md) | NovaStar TB40, TB50, MCTRL300 and the Huidu families from their datasheets, and the order to test them |
| [`tb50-with-pi5.md`](tb50-with-pi5.md) | Whether a TB50 works with a Pi 5 and a PC monitor on the bench |

One correction the bench made: `code-audit.md` gap 3 and `advisor-review.md` treat a new pixel-exact player mode as needed for a wall inside a larger frame. It is not: with the canvas equal to the output mode, the content rectangle already lands pixel for pixel (MC-07, MC-09). What is missing is knowing and holding the mode, not drawing it.
