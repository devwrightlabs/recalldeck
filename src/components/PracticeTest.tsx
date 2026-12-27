import { useMemo, useState } from 'react';
import { ArrowLeft, CheckCircle2, RotateCcw, XCircle } from 'lucide-react';
import type { Deck } from '../lib/types';
import {
  PRACTICE_MIN_CARDS,
  buildPracticeTest,
  isAnswerCorrect,
  scorePractice,
  type PracticeAnswer,
} from '../lib/practiceTest';

interface PracticeTestProps {
  deck: Deck;
  /** Returns the number of cards rescheduled, or -1 when the change could not be saved. */
  onApplyMisses: (deckId: string, missedCardIds: string[]) => number;
  onExit: () => void;
}

export function PracticeTest({ deck, onApplyMisses, onExit }: PracticeTestProps) {
  const [seed, setSeed] = useState(() => Date.now());
  const questions = useMemo(() => buildPracticeTest(deck, seed), [deck, seed]);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<PracticeAnswer[]>([]);
  const [typed, setTyped] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [fedBack, setFedBack] = useState<number | null>(null);

  const finished = index >= questions.length && questions.length > 0;
  const q = questions[index];

  function submit(given: string) {
    if (!q || picked !== null) return;
    setPicked(given);
    setAnswers((prev) => [...prev, { cardId: q.cardId, given, correct: isAnswerCorrect(given, q.answer) }]);
  }

  function next() {
    setPicked(null);
    setTyped('');
    setIndex((i) => i + 1);
  }

  function restart() {
    setSeed(Date.now());
    setIndex(0);
    setAnswers([]);
    setPicked(null);
    setTyped('');
    setFedBack(null);
  }

  const result = finished ? scorePractice(answers) : null;

  return (
    <section className="space-y-3" data-testid="practice-test" aria-labelledby="practice-title">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onExit}
          aria-label="Back to decks"
          className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
        </button>
        <div className="min-w-0">
          <h1 id="practice-title" className="truncate text-base font-extrabold text-slate-900">Practice Test · {deck.title}</h1>
          <p className="text-xs text-slate-500">Missed cards go back into your FSRS review queue.</p>
        </div>
      </div>

      {deck.cards.length < PRACTICE_MIN_CARDS || questions.length === 0 ? (
        <div className="rounded-3xl border border-slate-200 bg-white p-5 text-center" data-testid="practice-empty">
          <p className="text-sm font-bold text-slate-900">Add at least {PRACTICE_MIN_CARDS} cards to take a practice test</p>
          <p className="mt-1 text-xs text-slate-500">This deck has {deck.cards.length} card{deck.cards.length === 1 ? '' : 's'}.</p>
        </div>
      ) : result ? (
        <div className="rounded-3xl border border-slate-200 bg-white p-5 space-y-3" data-testid="practice-result">
          <p className="text-center text-4xl font-extrabold text-indigo-700 tabular-nums">{result.percent}%</p>
          <p className="text-center text-sm font-semibold text-slate-800">
            {result.correct} of {result.total} correct
          </p>
          {result.missedCardIds.length > 0 ? (
            <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3 space-y-2">
              <p className="text-xs font-bold text-amber-900">Missed {result.missedCardIds.length} card{result.missedCardIds.length === 1 ? '' : 's'}:</p>
              <ul className="space-y-1">
                {result.missedCardIds.map((id) => {
                  const question = questions.find((item) => item.cardId === id);
                  return (
                    <li key={id} className="text-xs text-amber-900">
                      <span className="font-semibold">{question?.prompt}</span> — {question?.answer}
                    </li>
                  );
                })}
              </ul>
              {fedBack === null ? (
                <button
                  type="button"
                  onClick={() => setFedBack(onApplyMisses(deck.id, result.missedCardIds))}
                  data-testid="practice-feed-fsrs"
                  className="min-h-[44px] w-full rounded-xl bg-indigo-600 px-3 text-xs font-bold text-white"
                >
                  Send missed cards to FSRS review
                </button>
              ) : (
                <>
                {fedBack !== null && fedBack < 0 ? (
                  <p className="text-xs font-semibold text-rose-700" role="alert" data-testid="practice-fed-back-failed">
                    Missed cards were not rescheduled because they could not be saved on this device.
                  </p>
                ) : (
                <p className="text-xs font-semibold text-emerald-700" role="status" data-testid="practice-fed-back">
                  {fedBack} missed card{fedBack === 1 ? '' : 's'} scheduled for review now.
                </p>
                )}
                </>
              )}
            </div>
          ) : (
            <p className="text-center text-xs font-semibold text-emerald-700" role="status">Perfect score — nothing to send back to review.</p>
          )}
          <button
            type="button"
            onClick={restart}
            className="min-h-[44px] w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700"
          >
            <RotateCcw className="w-4 h-4" aria-hidden="true" />
            New practice test
          </button>
        </div>
      ) : (
        <div className="rounded-3xl border border-slate-200 bg-white p-4 space-y-3">
          <p className="text-xs font-semibold text-slate-500">Question {index + 1} of {questions.length}</p>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
            <div className="h-full bg-indigo-500" style={{ width: ((index + (picked !== null ? 1 : 0)) / questions.length) * 100 + '%' }} />
          </div>
          <p className="text-lg font-bold leading-snug text-slate-900" data-testid="practice-prompt">{q.prompt}</p>

          {q.kind === 'choice' ? (
            <div className="space-y-2" role="group" aria-label="Answer choices">
              {q.choices.map((choice) => {
                const isPicked = picked === choice;
                const isAnswer = choice === q.answer;
                const tone = picked === null
                  ? 'border-slate-200 bg-slate-50 text-slate-800'
                  : isAnswer
                    ? 'border-emerald-400 bg-emerald-50 text-emerald-900'
                    : isPicked
                      ? 'border-rose-300 bg-rose-50 text-rose-900'
                      : 'border-slate-200 bg-white text-slate-500';
                return (
                  <button
                    key={choice}
                    type="button"
                    onClick={() => submit(choice)}
                    disabled={picked !== null}
                    data-testid="practice-choice"
                    className={'min-h-[48px] w-full rounded-xl border px-3 py-2 text-left text-sm font-semibold ' + tone}
                  >
                    {choice}
                  </button>
                );
              })}
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (typed.trim()) submit(typed);
              }}
              className="space-y-2"
            >
              <label htmlFor="practice-typed" className="sr-only">Your answer</label>
              <input
                id="practice-typed"
                type="text"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                disabled={picked !== null}
                autoComplete="off"
                placeholder="Type your answer"
                className="min-h-[48px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900"
              />
              {picked === null && (
                <button type="submit" disabled={!typed.trim()} className="min-h-[44px] w-full rounded-xl bg-indigo-600 text-xs font-bold text-white disabled:opacity-50">
                  Check answer
                </button>
              )}
            </form>
          )}

          {picked !== null && (
            <div className="space-y-2" role="status" aria-live="polite">
              {isAnswerCorrect(picked, q.answer) ? (
                <p className="inline-flex items-center gap-1.5 text-sm font-bold text-emerald-700"><CheckCircle2 className="w-4 h-4" aria-hidden="true" /> Correct</p>
              ) : (
                <p className="text-sm font-bold text-rose-700">
                  <XCircle className="mr-1 inline w-4 h-4" aria-hidden="true" />
                  Not quite. Answer: <span className="font-semibold">{q.answer}</span>
                </p>
              )}
              <button type="button" onClick={next} data-testid="practice-next" className="min-h-[48px] w-full rounded-xl bg-indigo-600 text-sm font-bold text-white">
                {index + 1 >= questions.length ? 'See score' : 'Next question'}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
