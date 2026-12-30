# The work board

What is planned, in progress and done is in `STATUS.md` on `main`, one card per piece of work (`CMS-37`). It is read
and changed only through the `status` CLI of the tinnox-status plugin; each change is one commit to `main`. A branch
never changes the file (`npm run check:board`), and its copy there is out of date as soon as the board moves.

Claude Code has `status` on its PATH and a `/status` skill. Any other agent (Codex, Cursor) on a machine with the
plugin installed defines it first, in the same command:

```sh
status() { node "$(ls -d ~/.claude/plugins/cache/tinnox-status/tinnox-status/*/bin/status.mjs | sort -V | tail -1)" "$@"; }
```

| To | Run |
|---|---|
| See the board, or one card | `status show`, `status card CMS-37` |
| Show it to the person, in the Orca app | `status board --open` (a tab beside the chat; tinnox-status 1.2.0 or later) |
| Propose work | `status add "<what>"` (it lands in Backlog as proposed) |
| Start, or open a pull request | `status move CMS-37 progress`, `status move CMS-37 review --pr 20` |
| Finish | `status done CMS-37 --pr 20 --evidence "<what shows it>"` |
| Keep a fact on a card | `status card note CMS-37 "<text>"` |

- `agree`, `decide`, `asked` and `urgent` record a person's words: only when they said it, with `--said "<their words>"`.
- A pull request names its card in the body: `Card: CMS-37`, or `Card: none`.
- `--dry-run` shows a change without writing it. `status --help` lists every verb.
