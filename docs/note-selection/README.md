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

## Dynamics editing — pp to ff (2026-12-31, after Gérico tried Berceuse)

Gérico tried to change the pp on the low A to ff and the box had no way to
say it: typing "!ff!A,,2" was silently swallowed (the dynamic in the typed
text was dropped, the note was unchanged, Confirm stayed disabled and the
hint wrongly said "Previewing"), and typing bare "ff" reads as two F notes
in ABC, so confirming it replaced the note with one F and left !pp! in
place. Clicking the "pp" marking itself did nothing.

Now the box has a Loudness list with the full abcjs dynamics dictionary
(pppp, ppp, pp, p, mp, mf, f, ff, fff, ffff, sfz, plus None to remove it),
so pp becomes ff with one tap. The typed form works too: "!ff!A,,2" and
"!ff!" alone both change only the loudness, the note stays. A bare "ff" is
rejected with a message that points at the list or the !ff! form, because
on its own it reads as F notes. The hint never says "Previewing" when
nothing is previewing. The other kept marks (!fermata! and friends) are
listed with a × button to remove one. Clicking a rendered dynamic marking
("pp" under the staff) now selects its note: abcjs reports the marking as
el_type "dynamicDecoration" with no character range (it is only selectable
when renderAbc is given selectTypes), so the note is resolved through the
parsed tune — the marking carries voice, line and measure, and the note in
that voice and measure carries the same decoration. Two details that
tripped the work: the engraver counts lines once per tune.lines entry,
title lines included, so the line indexes tune.lines directly; and a
dynamic marking has no pitches of its own, so the resolved note's pitches
are carried through or the box would say "pitch rest".

- `test-note-selection-dynamics.mjs` — headless-Chrome test: dropdown
  pp to ff and back, typed "!ff!A,,2" and "!ff!" alone, bare "ff" and
  "!zzz!" rejected, no-preview-when-unchanged, clicking a pp marking,
  removing a !fermata! with ×, Loudness None, desktop and iPhone size.
  51/51 checks pass on Berceuse; the 20/20 fix checks and the 14/14 seed
  regression checks still pass.
- The test helper's note search used to re-fetch a filtered target list,
  which dropped notes scrolled out of view and drifted its index, so the
  last notes of the piece (the Coda fermatas) were never clicked. It now
  scrolls each target into the centre and reads its coordinates in a
  separate step, from the same unfiltered list.
