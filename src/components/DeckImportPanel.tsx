import { useRef, useState } from 'react';
import { FileUp, Upload } from 'lucide-react';
import { IMPORT_MAX_CHARS, parseDeckImport, type ImportResult } from '../lib/deckImport';

interface DeckImportPanelProps {
  /** Return false when the deck could not be saved; the pasted text is then kept for a retry. */
  onImport: (title: string, subject: string, cards: { front: string; back: string }[]) => boolean | void;
}

export function DeckImportPanel({ onImport }: DeckImportPanelProps) {
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('');
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  function check(value: string) {
    setText(value);
    setPreview(value.trim() ? parseDeckImport(value) : null);
  }

  async function onFile(file: File | undefined) {
    setFileError(null);
    if (!file) return;
    if (file.size > IMPORT_MAX_CHARS * 2) {
      setFileError('That file is too large. Export a smaller deck (under 1 MB of text).');
      return;
    }
    try {
      const content = await file.text();
      if (!title) setTitle(file.name.replace(/\.[^.]+$/, '').slice(0, 120));
      check(content);
    } catch {
      setFileError('Could not read that file. Try pasting the text instead.');
    }
  }

  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-xs space-y-3" data-testid="deck-import">
      <div className="flex items-center gap-2">
        <FileUp className="w-4 h-4 text-indigo-600" aria-hidden="true" />
        <h2 className="text-base font-extrabold text-slate-900">Import from Anki or Quizlet</h2>
      </div>
      <p className="text-xs text-slate-500">
        Paste an Anki "Notes in Plain Text" export (tab-separated) or a Quizlet export (comma, tab, or semicolon). Up to 1,000 cards.
      </p>
      <input
        ref={fileRef}
        type="file"
        accept=".txt,.tsv,.csv,text/plain,text/csv,text/tab-separated-values"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => void onFile(e.target.files?.[0])}
        data-testid="import-file"
      />
      <button
        type="button"
        onClick={() => fileRef.current?.click()}
        className="min-h-[44px] w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 text-xs font-bold text-indigo-800"
      >
        <Upload className="w-4 h-4" aria-hidden="true" />
        Choose a .txt, .tsv, or .csv file
      </button>
      <label htmlFor="import-text" className="sr-only">Paste exported cards</label>
      <textarea
        id="import-text"
        rows={5}
        value={text}
        onChange={(e) => check(e.target.value)}
        placeholder={'mitochondria\tpowerhouse of the cell\nribosome\tmakes proteins'}
        className="w-full rounded-2xl border border-slate-300 bg-slate-50 p-3 font-mono text-xs text-slate-900"
      />
      <div className="grid grid-cols-2 gap-2">
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Deck title"
          aria-label="Imported deck title"
          className="min-h-[44px] w-full min-w-0 rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs"
        />
        <input
          type="text"
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          placeholder="Subject"
          aria-label="Imported deck subject"
          className="min-h-[44px] w-full min-w-0 rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs"
        />
      </div>

      {fileError && <p className="text-xs font-semibold text-rose-700" role="alert">{fileError}</p>}
      {preview && !preview.ok && (
        <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-800" role="alert" data-testid="import-error">
          {preview.error}
        </p>
      )}
      {preview && preview.ok && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 space-y-1" role="status" data-testid="import-preview">
          <p className="font-bold">Ready to import {preview.cards.length} card{preview.cards.length === 1 ? '' : 's'} ({preview.format}).</p>
          {preview.warnings.map((w) => <p key={w}>{w}</p>)}
          <p className="truncate text-emerald-800">First card: {preview.cards[0].front} → {preview.cards[0].back}</p>
        </div>
      )}
      <button
        type="button"
        disabled={!preview || !preview.ok}
        data-testid="import-submit"
        onClick={() => {
          if (!preview || !preview.ok) return;
          if (onImport(title || 'Imported deck', subject, preview.cards) === false) return;
          setText('');
          setPreview(null);
          setTitle('');
          setSubject('');
        }}
        className="min-h-[48px] w-full rounded-2xl bg-indigo-600 text-sm font-bold text-white disabled:opacity-50"
      >
        Import deck
      </button>
    </section>
  );
}
