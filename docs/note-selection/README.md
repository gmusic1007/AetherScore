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
- Fix verified 2026-12-30 (same headless setup, Berceuse pour Jericho):
  20/20 checks in `test-note-selection-fix.mjs` — the Am(add9) note and
  the !pp! low A open with no error, the labels and dynamics survive
  Confirm (the line reads `"^A""Am(add9)""^i(add9)"!mp!B2` after the
  change), invalid input is still rejected, desktop and iPhone size.
  The 14/14 seed-capsule checks still pass after the fix. One deliberate
  behaviour kept from the first version: Confirm stays grey while nothing
  changed (a no-op confirm would only close the box); it turns green the
  moment the note is typed.
- Remaining cosmetic quirk: the very long Berceuse subtitle line is wider
  than the notation panel, so its tail is clipped; the staff itself fits
  with no horizontal scrollbar.

## Fix — labels and marks are kept (2026-12-30, after Gérico tried Berceuse)

A note's character range in abcjs includes the annotations and dynamics in
front of it, e.g. `"^A""Am(add9)""^i(add9)"!mp!A2`, but the validator only
accepted a bare note, so the box opened already invalid and Confirm stayed
grey — and deleting the labels to make it work deleted them from the piece
for good. Now the range is split into labels/marks, note token, and suffix;
the box edits the note token only and shows the kept labels underneath, and
every preview and Confirm carries the labels and marks through untouched.
The layout was widened too: the notation column is now 3/5 of the width
(ABC 2/5) and taller, so the score is no longer cut off at the right edge.

- `test-note-selection-fix.mjs` — headless-Chrome test for the fix: the
  Am(add9) note and the !pp! low A on Berceuse, desktop and iPhone size.

- Try it with a real piece (Berceuse pour Jericho, EA Faille temporelle)
  from the disk capsules — not done here, needs a go-ahead to load a
  composition file into the app.
- Decide whether the prototype graduates: merge, deploy to the shelf, and
  whether single-note audio is wanted.
