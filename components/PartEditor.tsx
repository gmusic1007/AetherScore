import React, { useState, useEffect, useRef } from 'react';
import abcjs from 'abcjs';
import { useCapsuleStore } from '../stores/useCapsuleStore';
import type { Part } from '../types';
import { Bot, SlidersHorizontal, Music2, BrainCircuit, FileDown, Loader2 } from 'lucide-react';
import { exportToPDF } from '../utils/pdfExporter';

interface PartEditorProps {
  part: Part;
  capsuleId: string;
}

// ---------------------------------------------------------------------------
// Note-selection prototype — branch note-selection-261230 (2026-12-30).
// State machine: docs/note-selection/note-selection.smdf.json
//   Idle -> NoteSelected -> Editing -> Preview -> Applied
//   plus Cancelled / Reverted (final).
// One note selected at a time. A typed change must parse as valid ABC or it
// is rejected and the score stays as before. Confirm writes the change into
// the ABC source; Cancel / Esc / clicking empty space reverts and deselects.
// Fix 2026-12-30: a note's labels and marks (chord symbols, dynamics) are
// split off the note token on selection and carried through untouched, so
// changing a note can never delete them. The box edits the note only.
// The existing editor, capsule and shelf behaviour is untouched.
// ---------------------------------------------------------------------------

interface SelectedNote {
  startChar: number;
  endChar: number;
  snippet: string; // original ABC text of the note, labels and marks included
  prefix: string; // labels and marks in front of the note, e.g. "Am(add9)" !mp!
  noteToken: string; // the note itself, e.g. A2 — the only part the reader edits
  suffix: string; // anything after the note, e.g. > or ) — kept verbatim
  pitchNames: string; // e.g. "E" or "C E G" for a chord, "rest" for a rest
  measure: number | null; // 1-based, as shown to the reader
  voice: number | null; // 1-based, as shown to the reader
  classes: string; // abcjs classes of the clicked element, to re-highlight after re-render
}

const DURATION = String.raw`(?:\d+(?:\/\d*)?|\/\d*)?`;
const NOTE_TOKEN = String.raw`[_=^]{0,2}[A-Ga-gz][',]*${DURATION}`;
const CHORD_TOKEN = String.raw`\[(?:[_=^]{0,2}[A-Ga-gz][',]*\s*)+\]${DURATION}`;
// One ABC note, chord or rest, optionally tied: ^C2, _B, =E, C, D2, z8, [CEG]2, C-
const NOTE_SNIPPET_RE = new RegExp(`^(?:${NOTE_TOKEN}|${CHORD_TOKEN})-?$`);

// --- Fix (2026-12-30): keep the labels and marks. --------------------------
// abcjs reports a clicked note's character range WITH the annotations and
// dynamics that sit in front of it, e.g. "^A""Am(add9)""^i(add9)"!mp!A2.
// The validator above only accepts a bare note, so the box used to open
// already invalid, and Confirming after deleting the labels rewrote the
// whole range and lost them for good. So split the range into three parts:
// the labels/marks before the note, the note token itself, and anything
// after it. Only the note token is edited and validated; the other two
// parts are carried through untouched on every preview and Confirm.
// Prefix tokens that can sit in front of a note in ABC: "text" annotations
// (chord symbols included), !decoration! marks, slur marks, staccato,
// roll, trill, fermata, bows, {grace} notes, and inline fields [Q:...].
// abcjs can also report a range that starts or ends on a space, so the
// surrounding whitespace is carried as part of the prefix / suffix.
const PREFIX_TOKEN_RE = /^(?:"[^"]*"|![^!]*!|\{[^}]*\}|\[[A-Za-z]:[^\]]*\]|[().~THuv])/;
const NOTE_OR_CHORD_RE = new RegExp(`^(?:${NOTE_TOKEN}|${CHORD_TOKEN})-?`);

interface SplitNote {
  prefix: string;
  note: string;
  suffix: string;
}

function splitAnnotatedNote(snippet: string): SplitNote | null {
  const leading = /^\s*/.exec(snippet)?.[0] ?? '';
  const trailing = /\s*$/.exec(snippet)?.[0] ?? '';
  const core = snippet.slice(leading.length, snippet.length - trailing.length);
  let rest = core;
  let prefix = '';
  let m: RegExpExecArray | null;
  while ((m = PREFIX_TOKEN_RE.exec(rest))) {
    prefix += m[0];
    rest = rest.slice(m[0].length);
  }
  const noteMatch = NOTE_OR_CHORD_RE.exec(rest);
  if (!noteMatch) return null;
  return {
    prefix: leading + prefix,
    note: noteMatch[0],
    suffix: rest.slice(noteMatch[0].length) + trailing,
  };
}

// The whole tune must still parse to at least one staff line after the edit.
// (abcjs parseOnly is lenient about stray tokens, so the snippet regex above
// is the strict guard; this is the backstop that the tune stays renderable.)
function isValidAbc(abc: string): boolean {
  try {
    const tunes = abcjs.parseOnly(abc);
    return (
      tunes.length > 0 &&
      tunes.some((t: any) => t.lines && t.lines.some((l: any) => l.staff))
    );
  } catch {
    return false;
  }
}

// Rebuild the tune with only the note token replaced: the labels and
// marks around it (sel.prefix / sel.suffix) are carried through verbatim.
function buildCandidate(
  abc: string,
  sel: SelectedNote,
  newNote: string,
): string {
  return (
    abc.slice(0, sel.startChar) +
    sel.prefix +
    newNote +
    sel.suffix +
    abc.slice(sel.endChar)
  );
}

// 🎸 JamAI: This is the jam space! The left side is your sheet music, the right is the live band.
// Write a lick, and you'll see and hear it instantly. Let's make some noise!

const PartEditor: React.FC<PartEditorProps> = ({ part, capsuleId }) => {
  const [abcContent, setAbcContent] = useState(part.content);
  const [isPdfExporting, setIsPdfExporting] = useState(false);
  const updatePartContent = useCapsuleStore((state) => state.updatePartContent);

  const notationRef = useRef<HTMLDivElement>(null);
  const midiRef = useRef<HTMLDivElement>(null);

  // --- note selection state (machine: NoteSelected / Editing / Preview) ---
  const [selection, setSelection] = useState<SelectedNote | null>(null);
  const [draft, setDraft] = useState('');
  const [draftNote, setDraftNote] = useState(''); // note token parsed out of the draft
  const [draftValid, setDraftValid] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [previewAbc, setPreviewAbc] = useState<string | null>(null);
  const selectionRef = useRef<SelectedNote | null>(null);
  const noteClickedRef = useRef(false);
  const previewTimerRef = useRef<number | undefined>(undefined);
  // Latest-value mirrors for the click listener: the notation effect only
  // re-runs when displayAbc changes, so the listener must read the current
  // source and preview through refs, or a click after Confirm would slice
  // the snippet from the pre-confirm ABC (stale closure).
  const abcContentRef = useRef(abcContent);
  const previewAbcRef = useRef<string | null>(null);
  abcContentRef.current = abcContent;
  previewAbcRef.current = previewAbc;

  // 🧵 Synth: PDF export handler with error boundary
  const handlePdfExport = async () => {
    setIsPdfExporting(true);
    try {
      const capsule = useCapsuleStore.getState().getCapsule(capsuleId);
      const filename = capsule?.meta.titre
        ? `${capsule.meta.titre.toLowerCase().replace(/\s+/g, '-')}.pdf`
        : 'score.pdf';

      await exportToPDF(abcContent, { filename });
    } catch (error) {
      console.error('PDF export failed:', error);
      alert('Failed to export PDF. Please check your ABC notation is valid.');
    } finally {
      setIsPdfExporting(false);
    }
  };

  const clearSelection = () => {
    window.clearTimeout(previewTimerRef.current);
    selectionRef.current = null;
    setSelection(null);
    setDraft('');
    setDraftNote('');
    setDraftValid(false);
    setDraftError(null);
    setPreviewAbc(null);
    if (notationRef.current) {
      notationRef.current
        .querySelectorAll('.abcjs-note-selected')
        .forEach((el) => el.classList.remove('abcjs-note-selected'));
    }
  };

  // Re-highlight after a re-render. The classes string from the click is the
  // UNION of the classes of the note's several SVG elements, so no single
  // element carries all of them; select on the four that identify one note:
  // voice, line, measure and note index within the measure.
  const highlightByClasses = (classes: string) => {
    if (!notationRef.current || !classes) return;
    const identifying = classes
      .split(/\s+/)
      .filter((c) => /^(abcjs-[vlmn]\d+)$/.test(c));
    if (identifying.length === 0) return;
    const selector = '.' + identifying.join('.');
    try {
      notationRef.current
        .querySelectorAll(selector)
        .forEach((el) => el.classList.add('abcjs-note-selected'));
    } catch {
      // A class string we cannot query is not fatal; the box still opens.
    }
  };

  // The notation as shown: the live preview while editing, else the source.
  const displayAbc = previewAbc ?? abcContent;

  // ♠️ Nyro: Debounce the update to maintain structural integrity and avoid unnecessary re-renders.
  // (Persist only: the preview never reaches the store.)
  useEffect(() => {
    const handler = setTimeout(() => {
      updatePartContent(capsuleId, part.fileName, abcContent);
    }, 500);
    return () => {
      clearTimeout(handler);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abcContent, part.fileName, capsuleId]);

  // Live notation: re-rendered from displayAbc, so a valid typed change
  // previews at once. The click listener selects one note at a time.
  useEffect(() => {
    if (!notationRef.current) return;
    abcjs.renderAbc(notationRef.current, displayAbc, {
      responsive: 'resize',
      staffwidth: notationRef.current.clientWidth - 20,
      paddingleft: 10,
      paddingright: 10,
      add_classes: true,
      clickListener: (abcelem: any, _tuneNumber: number, classes: string, analysis: any) => {
        noteClickedRef.current = true;
        // A click on a note while a preview is showing discards the preview
        // first (machine: Preview --CancelClicked--> Reverted); the reader
        // clicks again on the reverted score to select. This keeps every
        // char range honest: ranges are always read against the ABC source.
        if (previewAbcRef.current !== null) {
          clearSelection();
          return;
        }
        if (!abcelem || abcelem.el_type !== 'note') return;
        if (typeof abcelem.startChar !== 'number' || typeof abcelem.endChar !== 'number') return;
        const snippet = abcContentRef.current.slice(abcelem.startChar, abcelem.endChar);
        // Split the labels and marks off the note token: the box edits the
        // note only, and the rest is carried through on Confirm. If the
        // range cannot be split, fall back to the whole snippet as before.
        const split = splitAnnotatedNote(snippet);
        const noteToken = split ? split.note : snippet;
        const pitchNames =
          abcelem.pitches && abcelem.pitches.length > 0
            ? abcelem.pitches.map((p: any) => p.name).join(' ')
            : 'rest';
        const next: SelectedNote = {
          startChar: abcelem.startChar,
          endChar: abcelem.endChar,
          snippet,
          prefix: split ? split.prefix : '',
          noteToken,
          suffix: split ? split.suffix : '',
          pitchNames,
          measure:
            analysis && typeof analysis.measure === 'number'
              ? analysis.measure + 1
              : null,
          voice:
            analysis && typeof analysis.voice === 'number'
              ? analysis.voice + 1
              : null,
          classes: classes || '',
        };
        // One note at a time: a new click replaces the old selection.
        if (notationRef.current) {
          notationRef.current
            .querySelectorAll('.abcjs-note-selected')
            .forEach((el) => el.classList.remove('abcjs-note-selected'));
        }
        if (analysis && analysis.selectableElement) {
          analysis.selectableElement.classList.add('abcjs-note-selected');
        }
        selectionRef.current = next;
        setSelection(next);
        // The box opens on the note token only, so it is valid from the
        // start and Confirm is enabled at once.
        setDraft(noteToken);
        setDraftNote(noteToken);
        setDraftValid(NOTE_SNIPPET_RE.test(noteToken));
        setDraftError(null);
        setPreviewAbc(null);
      },
    });
    // Re-rendering rebuilds the SVG, so re-apply the highlight by class.
    if (selectionRef.current) {
      highlightByClasses(selectionRef.current.classes);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayAbc]);

  // MIDI playback follows the confirmed source only, never the preview.
  useEffect(() => {
    const handler = setTimeout(() => {
      if (midiRef.current) {
        // Clear previous MIDI player before rendering new one
        midiRef.current.innerHTML = '';
        // Pre-existing: abcjs 6.2.2's default build has no renderMidi
        // (undefined on main too), so guard instead of throwing each render.
        // MIDI playback itself is out of scope for this prototype.
        const renderMidi = (abcjs as any).renderMidi;
        if (typeof renderMidi === 'function') {
          renderMidi(midiRef.current, abcContent, {
            generateDownload: true,
            downloadLabel: 'Download MIDI',
          });
        }
      }
    }, 500);
    return () => {
      clearTimeout(handler);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abcContent]);

  // Esc reverts and deselects while a note is selected.
  useEffect(() => {
    if (!selection) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') clearSelection();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection]);

  useEffect(() => () => window.clearTimeout(previewTimerRef.current), []);

  const handleDraftChange = (value: string) => {
    setDraft(value);
    if (!selection) return;
    const text = value.trim();
    window.clearTimeout(previewTimerRef.current);
    // Unchanged: the note token as opened, or the full text as written.
    if (text === selection.noteToken || text === selection.snippet) {
      setDraftNote(selection.noteToken);
      setDraftValid(true);
      setDraftError(null);
      setPreviewAbc(null);
      return;
    }
    // Only the note token inside the typed text is used: a reader may type
    // a bare note (B2) or paste the full annotated text, and in both cases
    // the labels and marks around it are the stored ones, kept untouched.
    const parsed = splitAnnotatedNote(text);
    const newNote = parsed ? parsed.note : null;
    if (!newNote || !NOTE_SNIPPET_RE.test(newNote)) {
      // Guard: rejected, the score stays as before.
      setDraftNote('');
      setDraftValid(false);
      setDraftError(
        'Not a valid ABC note (try a letter A–G with an optional duration, e.g. E2, or a chord like [CEG]).',
      );
      setPreviewAbc(null);
      return;
    }
    const candidate = buildCandidate(abcContent, selection, newNote);
    if (!isValidAbc(candidate)) {
      setDraftNote('');
      setDraftValid(false);
      setDraftError('That change would break the tune, so it was not previewed.');
      setPreviewAbc(null);
      return;
    }
    setDraftNote(newNote);
    setDraftValid(true);
    setDraftError(null);
    previewTimerRef.current = window.setTimeout(() => {
      setPreviewAbc(candidate);
    }, 200);
  };

  const handleConfirm = () => {
    if (!selection || !draftValid || !draftNote) return;
    const candidate = buildCandidate(abcContent, selection, draftNote);
    if (!isValidAbc(candidate)) {
      setDraftError('That change would break the tune, so it was not applied.');
      return;
    }
    setAbcContent(candidate);
    clearSelection();
  };

  // Clicking empty space in the notation reverts and deselects.
  // (A click on a note sets noteClickedRef first, so it is not treated as empty.)
  const handleNotationClick = () => {
    if (noteClickedRef.current) {
      noteClickedRef.current = false;
      return;
    }
    if (selection) clearSelection();
  };

  const handleTextareaChange = (value: string) => {
    setAbcContent(value);
    // Editing the source directly invalidates any open selection's char range.
    if (selection) clearSelection();
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-5 gap-6 h-full">
      <div className="flex flex-col h-[70vh] md:col-span-2">
        <h3 className="text-lg font-semibold mb-2 text-gray-300">ABC Scribe</h3>
        <textarea
          value={abcContent}
          onChange={(e) => handleTextareaChange(e.target.value)}
          className="flex-grow bg-gray-900/80 border border-portal-border rounded-md p-4 font-mono text-sm text-aureon-green resize-none outline-none focus:ring-2 focus:ring-aureon-green"
          spellCheck="false"
        />
      </div>

      <div className="flex flex-col gap-6 h-[70vh] md:col-span-3">
        <div>
          <h3 className="text-lg font-semibold mb-2 text-gray-300">Live Notation</h3>
          <div
            ref={notationRef}
            data-testid="live-notation"
            onClick={handleNotationClick}
            className="bg-gray-900/80 border border-portal-border rounded-md p-4 overflow-auto max-h-[40vh]"
          ></div>
          {selection && (
            <div
              data-testid="note-edit-box"
              className="mt-3 rounded-md border border-aureon-green/60 bg-gray-900 p-3"
            >
              <p className="text-sm text-gray-300">
                Note <span className="font-mono text-aureon-green">{selection.noteToken}</span>
                {' · '}pitch {selection.pitchNames}
                {selection.measure !== null && ` · measure ${selection.measure}`}
                {selection.voice !== null && ` · voice ${selection.voice}`}
              </p>
              {(selection.prefix.trim() || selection.suffix.trim()) && (
                <p className="mt-1 text-xs text-gray-400">
                  Kept with this note:{' '}
                  <span className="font-mono text-gray-300">
                    {selection.prefix}
                    {selection.suffix}
                  </span>{' '}
                  — changing the note never deletes it.
                </p>
              )}
              <input
                value={draft}
                onChange={(e) => handleDraftChange(e.target.value)}
                aria-label="New note for the selected note (labels and marks are kept)"
                className="mt-2 w-full bg-gray-800 border border-portal-border rounded-md p-2 font-mono text-sm text-aureon-green outline-none focus:ring-2 focus:ring-aureon-green"
                spellCheck={false}
              />
              {draftError && (
                <p className="mt-1 text-xs text-red-400">{draftError}</p>
              )}
              {previewAbc !== null && !draftError && (
                <p className="mt-1 text-xs text-aureon-green">
                  Previewing in the score above — Confirm to keep it.
                </p>
              )}
              <div className="mt-2 flex gap-2">
                <button
                  onClick={handleConfirm}
                  disabled={!draftValid || !draftNote || draftNote === selection.noteToken}
                  className="px-3 py-1.5 bg-aureon-green text-gray-900 font-semibold rounded-lg shadow-md hover:bg-aureon-green/80 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Confirm
                </button>
                <button
                  onClick={clearSelection}
                  className="px-3 py-1.5 bg-gray-700 text-white font-semibold rounded-lg shadow-md hover:bg-gray-600 transition-colors"
                >
                  Cancel
                </button>
              </div>
              <p className="text-xs text-gray-500 mt-2">
                Esc or clicking empty space reverts and deselects.
              </p>
            </div>
          )}
        </div>

        <div>
           <h3 className="text-lg font-semibold mb-2 text-gray-300">MIDI Playback</h3>
           <div ref={midiRef} className="bg-gray-900/80 border border-portal-border rounded-md p-4"></div>
        </div>

        <div>
            <h3 className="text-lg font-semibold mb-2 text-gray-300">Alchemical Forge</h3>
            <div className="flex flex-wrap gap-4">
                 {/* 🌿 Aureon: These are portals to other forms. What does your music want to become? */}
                <button
                  onClick={handlePdfExport}
                  disabled={isPdfExporting}
                  className="flex items-center gap-2 px-3 py-2 bg-aureon-green text-gray-900 font-semibold rounded-lg shadow-md hover:bg-aureon-green/80 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isPdfExporting ? (
                    <><Loader2 size={18} className="animate-spin" /> Exporting...</>
                  ) : (
                    <><FileDown size={18} /> Export to PDF</>
                  )}
                </button>
                <button className="flex items-center gap-2 px-3 py-2 bg-gray-700 text-white font-semibold rounded-lg shadow-md hover:bg-gray-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed" disabled>
                    <Music2 size={18} /> To MusicXML
                </button>
                 <button className="flex items-center gap-2 px-3 py-2 bg-gray-700 text-white font-semibold rounded-lg shadow-md hover:bg-gray-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed" disabled>
                    <SlidersHorizontal size={18} /> To WAV
                </button>
                <button className="flex items-center gap-2 px-3 py-2 bg-gray-700 text-white font-semibold rounded-lg shadow-md hover:bg-gray-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed" disabled>
                    <BrainCircuit size={18} /> Ask AI Agent
                </button>
            </div>
            <p className="text-xs text-gray-500 mt-2">✨ PDF export now available! MusicXML & WAV coming in v0.2</p>
        </div>
      </div>
    </div>
  );
};

export default PartEditor;
