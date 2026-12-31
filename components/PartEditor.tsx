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
// The existing editor, capsule and shelf behaviour is untouched.
// ---------------------------------------------------------------------------

interface SelectedNote {
  startChar: number;
  endChar: number;
  snippet: string; // original ABC text of the note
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

function buildCandidate(
  abc: string,
  sel: SelectedNote,
  snippet: string,
): string {
  return abc.slice(0, sel.startChar) + snippet + abc.slice(sel.endChar);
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
        const pitchNames =
          abcelem.pitches && abcelem.pitches.length > 0
            ? abcelem.pitches.map((p: any) => p.name).join(' ')
            : 'rest';
        const next: SelectedNote = {
          startChar: abcelem.startChar,
          endChar: abcelem.endChar,
          snippet,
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
        setDraft(snippet);
        setDraftValid(true);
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
    if (text === selection.snippet) {
      setDraftValid(true);
      setDraftError(null);
      setPreviewAbc(null);
      return;
    }
    if (!NOTE_SNIPPET_RE.test(text)) {
      // Guard: rejected, the score stays as before.
      setDraftValid(false);
      setDraftError(
        'Not a valid ABC note (try a letter A–G with an optional duration, e.g. E2, or a chord like [CEG]).',
      );
      setPreviewAbc(null);
      return;
    }
    const candidate = buildCandidate(abcContent, selection, text);
    if (!isValidAbc(candidate)) {
      setDraftValid(false);
      setDraftError('That change would break the tune, so it was not previewed.');
      setPreviewAbc(null);
      return;
    }
    setDraftValid(true);
    setDraftError(null);
    previewTimerRef.current = window.setTimeout(() => {
      setPreviewAbc(candidate);
    }, 200);
  };

  const handleConfirm = () => {
    if (!selection || !draftValid) return;
    const candidate = buildCandidate(
      abcContent,
      selection,
      draft.trim(),
    );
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
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6 h-full">
      <div className="flex flex-col h-[70vh]">
        <h3 className="text-lg font-semibold mb-2 text-gray-300">ABC Scribe</h3>
        <textarea
          value={abcContent}
          onChange={(e) => handleTextareaChange(e.target.value)}
          className="flex-grow bg-gray-900/80 border border-portal-border rounded-md p-4 font-mono text-sm text-aureon-green resize-none outline-none focus:ring-2 focus:ring-aureon-green"
          spellCheck="false"
        />
      </div>

      <div className="flex flex-col gap-6 h-[70vh]">
        <div>
          <h3 className="text-lg font-semibold mb-2 text-gray-300">Live Notation</h3>
          <div
            ref={notationRef}
            data-testid="live-notation"
            onClick={handleNotationClick}
            className="bg-gray-900/80 border border-portal-border rounded-md p-4 overflow-auto max-h-[25vh]"
          ></div>
          {selection && (
            <div
              data-testid="note-edit-box"
              className="mt-3 rounded-md border border-aureon-green/60 bg-gray-900 p-3"
            >
              <p className="text-sm text-gray-300">
                Note <span className="font-mono text-aureon-green">{selection.snippet}</span>
                {' · '}pitch {selection.pitchNames}
                {selection.measure !== null && ` · measure ${selection.measure}`}
                {selection.voice !== null && ` · voice ${selection.voice}`}
              </p>
              <input
                value={draft}
                onChange={(e) => handleDraftChange(e.target.value)}
                aria-label="ABC snippet for the selected note"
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
                  disabled={!draftValid || draft.trim() === selection.snippet}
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
