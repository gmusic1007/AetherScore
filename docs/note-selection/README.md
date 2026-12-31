# Note selection — prototype (branch `note-selection-261230`)

Click a note in the rendered score, edit its ABC snippet in a small box,
preview the change live, confirm to apply or cancel to revert.

## The flow

1. Open a capsule, open a part. The score renders as before.
2. Click a note. It lights up green and an edit box opens under the score
   with that note's ABC snippet, pitch, measure and voice.
3. Type a change. A valid ABC note (or chord, or rest) re-renders the
   notation at once — that is the preview. An invalid snippet is rejected
   with an error and the score stays as before.
4. **Confirm** writes the change into the ABC source (and the capsule store).
   **Cancel**, **Esc** or clicking empty space drops the draft and the score
   goes back to how it was. Clicking another note selects that note instead;
   one note is selected at a time.

## Files

- `note-selection.smdf.json` — the state machine, drawn with the
  miadi-stateloom plugin (v0.2.10): Idle → NoteSelected → Editing →
  Preview → Applied, plus Cancelled / Reverted (final). Checked with the
  plugin: `validate_definition` clean, `check_system` 0 errors, 0 warnings.
- `note-selection.sysdf.json` — the system holding the machine (one member).
- `Note_selection_walkthrough.tour.json` — a 6-step guided tour of the
  machine: click a note, see the box, type a change, preview it, confirm it.
- `note-selection.svg` — the machine rendered (`smcx render --as svg`).
- `test-note-selection.mjs` — the headless-Chrome test that produced the
  captures (Playwright, `npm i playwright-core`, system Chrome).

## Code

- `components/PartEditor.tsx` — the prototype. It uses abcjs 6.2.2
  `renderAbc` with `clickListener` (verified against the installed
  `node_modules/abcjs` sources) and `add_classes: true`; the clicked
  element's char range (`startChar`/`endChar`) locates the note in the ABC
  source, and `analysis.voice` / `analysis.measure` give voice and measure.
  The preview never touches the store; only Confirm writes.
- `src/index.css` — the green highlight for the selected note.

One pre-existing bug found while testing, fixed by guarding only:
`abcjs.renderMidi` is `undefined` in the installed abcjs 6.2.2 build, on
`main` too, so the MIDI player threw on every render. The call is now
guarded; no MIDI player renders either way. Real MIDI playback is out of
scope for this prototype, and there is no single-note playback yet.

## How to try it

```sh
git checkout note-selection-261230
npm ci
npm run dev        # http://localhost:3000 — open the Zocharti Loch capsule
```

Nothing here is deployed and nothing is merged.

## What was verified (2026-12-30)

- `npm run build` passes.
- 14/14 headless-Chrome checks pass (desktop 1440×900 and iPhone 390×844):
  select, preview, invalid rejected, Esc, Confirm, persistence to
  localStorage, empty-space deselect, and clicking a note after Confirm
  reads the new source. Tested on the app's own seed capsule only; no
  composition file was added to the repo.

## Open

- Try it with a real piece (Berceuse pour Jericho, EA Faille temporelle)
  from the disk capsules — not done here, needs a go-ahead to load a
  composition file into the app.
- Decide whether the prototype graduates: merge, deploy to the shelf, and
  whether single-note audio is wanted.
