import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Award,
  CheckCircle2,
  Download,
  Lock,
  Printer,
  RotateCcw,
  Sparkles,
  Volume2,
  Zap,
} from 'lucide-react';
import { computeDeckMastery, isCardDue, previewIntervals, scheduleCard } from '../lib/fsrs';
import { exportDeckAsAnkiTsv, exportDeckAsCsv } from '../lib/pegpay';
import type { Deck, Flashcard, Rating } from '../lib/types';

interface StudySessionProps {
  deck: Deck;
  hasPaidPass: boolean;
  onRateCard: (deckId: string, cardId: string, updatedCard: Flashcard) => void;
  onOpenPassModal: () => void;
  onStampCertificate: (deck: Deck) => void;
  onExit: () => void;
}

export function StudySession({
  deck,
  hasPaidPass,
  onRateCard,
  onOpenPassModal,
  onStampCertificate,
  onExit,
}: StudySessionProps) {
  const [cramMode, setCramMode] = useState(false);
  const [flipped, setFlipped] = useState(false);
  const [reviewedCount, setReviewedCount] = useState(0);
  const [queueIds, setQueueIds] = useState<string[]>(() => {
    const due = deck.cards.filter((c) => isCardDue(c)).map((c) => c.id);
    return due.length > 0 ? due : deck.cards.map((c) => c.id);
  });
  const [speaking, setSpeaking] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const touchStartX = useRef<number | null>(null);

  const cardMap = useMemo(() => new Map(deck.cards.map((c) => [c.id, c])), [deck.cards]);
  const currentCard = queueIds.length > 0 ? cardMap.get(queueIds[0]) ?? null : null;
  const mastery = computeDeckMastery(deck.cards);

  const startCram = () => {
    setCramMode(true);
    setFlipped(false);
    setReviewedCount(0);
    setQueueIds(deck.cards.map((c) => c.id));
  };

  const handleRate = useCallback(
    (rating: Rating) => {
      if (!currentCard) return;
      const { next } = scheduleCard(currentCard.schedule, rating);
      const updated: Flashcard = { ...currentCard, schedule: next };
      onRateCard(deck.id, currentCard.id, updated);
      setReviewedCount((c) => c + 1);
      setFlipped(false);
      setQueueIds((prev) => {
        const rest = prev.slice(1);
        // If user hit Again, re-queue at end of this sprint
        return rating === 1 ? [...rest, currentCard.id] : rest;
      });
    },
    [currentCard, deck.id, onRateCard],
  );

  // Keyboard support: Space to flip, 1-4 to rate
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!currentCard) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (flipped && ['1', '2', '3', '4'].includes(e.key)) {
        handleRate(Number(e.key) as Rating);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [currentCard, flipped, handleRate]);

  const speakCurrent = () => {
    if (!currentCard) return;
    if (!hasPaidPass) {
      onOpenPassModal();
      return;
    }
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setExportNotice('Audio readback is not supported in this browser.');
      return;
    }
    window.speechSynthesis.cancel();
    const text = flipped ? currentCard.back : currentCard.front;
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 0.98;
    utter.onstart = () => setSpeaking(true);
    utter.onend = () => setSpeaking(false);
    utter.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(utter);
  };

  const triggerDownload = (filename: string, content: string, mime: string) => {
    if (!hasPaidPass) {
      onOpenPassModal();
      return;
    }
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    setExportNotice(`Exported ${filename}`);
    window.setTimeout(() => setExportNotice(null), 2500);
  };

  const intervals = currentCard ? previewIntervals(currentCard.schedule) : null;

  return (
    <div className="space-y-4">
      {/* Top bar */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onExit}
          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-slate-700 hover:bg-slate-200/70"
        >
          <ArrowLeft className="w-4 h-4" />
          Decks
        </button>

        <div className="text-center min-w-0">
          <p className="text-sm font-bold text-slate-900 truncate">{deck.title}</p>
          <p className="text-xs font-medium text-slate-500">
            {cramMode ? 'Cram Drill' : 'FSRS Smart Review'} · {mastery}% mastered
          </p>
        </div>

        <button
          type="button"
          onClick={speakCurrent}
          aria-label="Audio readback"
          className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
        >
          {hasPaidPass ? (
            <Volume2 className={`w-4 h-4 ${speaking ? 'text-indigo-600 animate-pulse' : ''}`} />
          ) : (
            <Lock className="w-4 h-4 text-slate-400" />
          )}
        </button>
      </div>

      {/* Progress pill */}
      <div className="flex items-center justify-between text-xs text-slate-600 px-1">
        <span>{reviewedCount} reviewed this sprint</span>
        <span>{queueIds.length} remaining</span>
      </div>
      <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
        <div
          className="h-full rounded-full bg-indigo-600 transition-all duration-300"
          style={{
            width: `${Math.min(100, Math.round((reviewedCount / Math.max(1, reviewedCount + queueIds.length)) * 100))}%`,
          }}
        />
      </div>

      {currentCard ? (
        <>
          {/* 3D Flip Card */}
          <div
            className="perspective-1000"
            onTouchStart={(e) => {
              touchStartX.current = e.touches[0]?.clientX ?? null;
            }}
            onTouchEnd={(e) => {
              if (touchStartX.current === null || !flipped) return;
              const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
              const dx = endX - touchStartX.current;
              touchStartX.current = null;
              if (dx > 70) handleRate(3);
              else if (dx < -70) handleRate(1);
            }}
          >
            <button
              type="button"
              onClick={() => setFlipped((f) => !f)}
              aria-label={flipped ? 'Show question side' : 'Reveal answer'}
              data-testid="study-flashcard"
              className="w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded-3xl"
            >
              <div
                className={`relative min-h-[260px] w-full transition-transform duration-300 preserve-3d ${
                  flipped ? 'rotate-y-180' : ''
                }`}
              >
                {/* Front */}
                <div className="absolute inset-0 backface-hidden rounded-3xl border border-slate-200 bg-white p-6 shadow-sm flex flex-col justify-between">
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span className="rounded-full bg-indigo-50 text-indigo-700 px-2.5 py-1">
                      {currentCard.kind === 'cloze' ? 'Fill-in-the-Blank' : 'Question'}
                    </span>
                    <span className="text-slate-400">Tap to flip</span>
                  </div>
                  <p className="text-lg font-semibold leading-snug text-slate-900 my-4">
                    {currentCard.front}
                  </p>
                  <p className="text-xs text-slate-500">
                    Free FSRS scheduling · Stability {currentCard.schedule.stability.toFixed(1)}d
                  </p>
                </div>

                {/* Back */}
                <div className="absolute inset-0 backface-hidden rotate-y-180 rounded-3xl border-2 border-indigo-200 bg-indigo-50/50 p-6 shadow-sm flex flex-col justify-between">
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span className="rounded-full bg-emerald-100 text-emerald-800 px-2.5 py-1">
                      Answer
                    </span>
                    <span className="text-slate-500">Swipe ← Again · Good →</span>
                  </div>
                  <p className="text-lg font-bold leading-snug text-slate-900 my-4">
                    {currentCard.back}
                  </p>
                  <p className="text-xs text-slate-600">
                    Rate how well you recalled this to schedule the next review.
                  </p>
                </div>
              </div>
            </button>
          </div>

          {/* Action / Rating bar */}
          {!flipped ? (
            <button
              type="button"
              onClick={() => setFlipped(true)}
              data-testid="reveal-answer-btn"
              className="w-full min-h-[52px] rounded-2xl bg-indigo-600 px-4 py-3.5 text-base font-semibold text-white shadow-sm hover:bg-indigo-700 active:scale-[0.99] transition"
            >
              Show Answer
            </button>
          ) : (
            <div className="grid grid-cols-4 gap-2" data-testid="rating-buttons">
              {(
                [
                  { r: 1 as Rating, label: 'Again', cls: 'bg-rose-50 border-rose-200 text-rose-800 hover:bg-rose-100' },
                  { r: 2 as Rating, label: 'Hard', cls: 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100' },
                  { r: 3 as Rating, label: 'Good', cls: 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100' },
                  { r: 4 as Rating, label: 'Easy', cls: 'bg-indigo-50 border-indigo-200 text-indigo-800 hover:bg-indigo-100' },
                ] as const
              ).map((btn) => (
                <button
                  key={btn.r}
                  type="button"
                  onClick={() => handleRate(btn.r)}
                  data-testid={`rate-${btn.label.toLowerCase()}`}
                  className={`min-h-[56px] rounded-2xl border px-2 py-2 flex flex-col items-center justify-center font-semibold transition active:scale-95 ${btn.cls}`}
                >
                  <span className="text-sm">{btn.label}</span>
                  <span className="text-xs opacity-80 tabular-nums mt-0.5">
                    {intervals?.[btn.r]}
                  </span>
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        /* Session Complete */
        <div
          className="rounded-3xl border border-emerald-200 bg-white p-6 text-center shadow-sm space-y-4"
          data-testid="session-complete"
        >
          <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-7 h-7" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-slate-900">Sprint Complete!</h3>
            <p className="text-sm text-slate-600 mt-1">
              You reviewed {reviewedCount} cards. Deck mastery is now{' '}
              <span className="font-bold text-emerald-700">{mastery}%</span>.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => onStampCertificate(deck)}
              className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              <Award className="w-4 h-4" />
              Stamp Pi-Verified Mastery Certificate
            </button>
            <button
              type="button"
              onClick={startCram}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-100"
            >
              <RotateCcw className="w-4 h-4" />
              Run Cram Drill ({deck.cards.length} cards)
            </button>
          </div>
        </div>
      )}

      {/* Utility strip: Cram + Offline Export */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
            Study Tools &amp; Escape Hatch
          </span>
          {!hasPaidPass && (
            <button
              type="button"
              onClick={onOpenPassModal}
              className="text-xs font-semibold text-indigo-700 underline underline-offset-2 min-h-[44px] px-1"
            >
              Unlock with Exam Pack
            </button>
          )}
        </div>
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={startCram}
            className="min-h-[44px] inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            <Zap className="w-3.5 h-3.5 text-amber-500" />
            Cram All
          </button>
          <button
            type="button"
            onClick={() =>
              triggerDownload(
                `${deck.shareCode.toLowerCase()}.csv`,
                exportDeckAsCsv(deck),
                'text/csv;charset=utf-8',
              )
            }
            className="min-h-[44px] inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            <Download className="w-3.5 h-3.5 text-indigo-600" />
            CSV
          </button>
          <button
            type="button"
            onClick={() =>
              triggerDownload(
                `${deck.shareCode.toLowerCase()}-anki.tsv`,
                exportDeckAsAnkiTsv(deck),
                'text/tab-separated-values;charset=utf-8',
              )
            }
            className="min-h-[44px] inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            <Printer className="w-3.5 h-3.5 text-emerald-600" />
            Anki TSV
          </button>
        </div>
        {exportNotice && (
          <p className="text-xs font-medium text-emerald-700 text-center">{exportNotice}</p>
        )}
      </div>
    </div>
  );
}
