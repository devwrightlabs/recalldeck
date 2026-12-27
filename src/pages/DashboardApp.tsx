import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Award,
  BookOpen,
  Calendar,
  ClipboardCheck,
  Check,
  Copy,
  FileText,
  Gift,
  HelpCircle,
  Layers,
  LogOut,
  Play,
  Plus,
  RefreshCw,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import { MasteryHeatmap } from '../components/MasteryHeatmap';
import { PegPayCheckoutModal } from '../components/PegPayCheckoutModal';
import { StudySession } from '../components/StudySession';
import { PracticeTest } from '../components/PracticeTest';
import { DeckImportPanel } from '../components/DeckImportPanel';
import { applyMissesToFsrs } from '../lib/practiceTest';
import { importedCardsToDeck } from '../lib/deckImport';
import { buildCramSheetHtml } from '../lib/cramSheet';
import { computeDeckMastery, createNewCardSchedule, isCardDue } from '../lib/fsrs';
import { draftsToFlashcards, parseStudyNotes, SAMPLE_LECTURE_NOTES } from '../lib/notesParser';
import {
  buildExamIcs,
  fetchPegPayQuotes,
  formatPiAmount,
  generateMasteryDigest,
  PEGPAY_ITEMS,
} from '../lib/pegpay';
import {
  computeStreak,
  createStarterDecks,
  generateShareCode,
  loadDecks,
  loadEntitlements,
  loadStudyLog,
  commitDecks,
  saveEntitlements,
  saveStudyLog,
  todayKey,
} from '../lib/storage';
import { shareMasteryCertificate } from '../lib/certificateShare';
import {
  SQUAD_MAX_PAYLOAD_CHARS,
  buildSquadShareLink,
  classifySquadInput,
  decodeSquadPayload,
  encodeSquadDeck,
  readSquadPayloadFromLocation,
  squadDeckToLocalDeck,
  SQUAD_LEGACY_UNKNOWN_MESSAGE,
  type SquadSharedDeck,
} from '../lib/squadShare';
import type {
  Deck,
  MasteryCertificate,
  Flashcard,
  PegPaySku,
  PiUserSession,
  QuoteBook,
  StudyLogMap,
  UserEntitlements,
} from '../lib/types';

type Tab = 'decks' | 'create' | 'pi';

interface DashboardAppProps {
  session: PiUserSession;
  onSignOut: () => void;
}

export function DashboardApp({ session, onSignOut }: DashboardAppProps) {
  const [tab, setTab] = useState<Tab>('decks');
  const [decks, setDecksState] = useState<Deck[]>(() => loadDecks());
  const decksRef = useRef<Deck[]>(decks);
  const [entitlements, setEntitlements] = useState<UserEntitlements>(() => loadEntitlements());
  const [studyLog, setStudyLog] = useState<StudyLogMap>(() => loadStudyLog());
  const [activeDeckId, setActiveDeckId] = useState<string | null>(null);

  // PegPay Quote state (loading skeleton, error banner, live/cached/reference)
  const [quoteBook, setQuoteBook] = useState<QuoteBook | null>(null);
  const [quotesLoading, setQuotesLoading] = useState(true);
  const [quoteError, setQuoteError] = useState<string | null>(null);

  // Checkout modal state
  const [checkoutReq, setCheckoutReq] = useState<{
    sku: PegPaySku;
    deck?: Deck;
    contextLabel?: string;
  } | null>(null);

  // Notes-to-Deck generator state
  const [newTitle, setNewTitle] = useState('');
  const [newSubject, setNewSubject] = useState('');
  const [newExamDate, setNewExamDate] = useState('');
  const [notesInput, setNotesInput] = useState('');

  // Join Study-Squad code input
  const [squadInput, setSquadInput] = useState('');
  const [squadLinkFallback, setSquadLinkFallback] = useState<{ deckId: string; link: string } | null>(null);
  const [squadShareNotice, setSquadShareNotice] = useState<{ deckId: string; text: string; tone: 'warn' | 'error' } | null>(null);
  const [practiceDeckId, setPracticeDeckId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3200);
  }, []);

  const loadQuotes = useCallback(async () => {
    setQuotesLoading(true);
    const res = await fetchPegPayQuotes();
    setQuoteBook(res.book);
    setQuoteError(res.error ?? null);
    setQuotesLoading(false);
  }, []);

  useEffect(() => {
    void loadQuotes();
  }, [loadQuotes]);

  // Decks, entitlements, and the study log are written synchronously by the commit helpers below,
  // before the UI changes, so a failed write (for example full storage) never shows as saved.

  /** Write the next deck list first; only update the screen if the write succeeded. */
  const setDecks = (update: Deck[] | ((prev: Deck[]) => Deck[])): boolean => {
    const result = commitDecks(decksRef.current, update);
    if (!result.ok) {
      setStorageError(result.error);
      return false;
    }
    decksRef.current = result.decks;
    setDecksState(result.decks);
    setStorageError(null);
    return true;
  };

  const commitEntitlements = (update: (prev: UserEntitlements) => UserEntitlements): boolean => {
    const next = update(entitlements);
    if (!saveEntitlements(next)) {
      setStorageError(
        'Could not save your pass or certificate on this device. Storage may be full, so this change was not kept.',
      );
      return false;
    }
    setEntitlements(next);
    return true;
  };

  const hasPaidPass =
    entitlements.tier === 'exam_pack' || entitlements.tier === 'term_pass';

  const activeDeck = useMemo(
    () => decks.find((d) => d.id === activeDeckId) ?? null,
    [decks, activeDeckId],
  );

  const practiceDeck = useMemo(
    () => decks.find((d) => d.id === practiceDeckId) ?? null,
    [decks, practiceDeckId],
  );

  const handleDownloadCramSheet = (deck: Deck) => {
    if (deck.cards.length === 0) {
      showToast('Add at least one card before making a cram sheet.');
      return;
    }
    const blob = new Blob([buildCramSheetHtml(deck)], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = (deck.shareCode || 'deck').toLowerCase() + '-cram-sheet.html';
    a.click();
    URL.revokeObjectURL(url);
    showToast('Cram sheet downloaded — weakest and due cards first. Print it or open it to study.');
  };

  const parsedDrafts = useMemo(() => parseStudyNotes(notesInput), [notesInput]);

  const totalDue = useMemo(
    () => decks.reduce((sum, d) => sum + d.cards.filter((c) => isCardDue(c)).length, 0),
    [decks],
  );

  const handleRateCard = useCallback((deckId: string, cardId: string, updatedCard: Flashcard) => {
    const saved = setDecks((prev) =>
      prev.map((d) =>
        d.id === deckId
          ? {
              ...d,
              updatedAt: Date.now(),
              cards: d.cards.map((c) => (c.id === cardId ? updatedCard : c)),
            }
          : d,
      ),
    );
    if (!saved) return;
    const k = todayKey();
    const nextLog = { ...studyLog, [k]: (studyLog[k] ?? 0) + 1 };
    if (saveStudyLog(nextLog)) setStudyLog(nextLog);
    else setStorageError('Your card review was saved, but today\'s study count could not be saved. Storage may be full.');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studyLog]);

  const handleCreateDeck = (e: React.FormEvent) => {
    e.preventDefault();
    if (parsedDrafts.length === 0) {
      showToast('Paste notes with at least 1 term/definition or {{cloze}} card.');
      return;
    }
    const now = Date.now();
    const title = newTitle.trim() || 'Quick Study Deck';
    const created: Deck = {
      id: `deck-${now}`,
      title,
      subject: newSubject.trim() || 'General Study',
      authorHandle: `@${session.username}`,
      shareCode: generateShareCode(title),
      examDate: newExamDate || undefined,
      createdAt: now,
      updatedAt: now,
      cards: draftsToFlashcards(parsedDrafts, now),
    };
    if (!setDecks((prev) => [created, ...prev])) return;
    setNewTitle('');
    setNewSubject('');
    setNewExamDate('');
    setNotesInput('');
    setActiveDeckId(created.id);
    setTab('decks');
    showToast(`Created "${created.title}" with ${created.cards.length} cards!`);
  };

  const importSharedSquadDeck = (shared: SquadSharedDeck): boolean => {
    const duplicate = decks.find(
      (d) =>
        d.title === shared.title &&
        d.cards.length === shared.cards.length &&
        d.cards.every((c, i) => c.front === shared.cards[i].front && c.back === shared.cards[i].back),
    );
    if (duplicate) {
      setActiveDeckId(duplicate.id);
      setTab('decks');
      showToast(`You already have "${duplicate.title}" — opened it.`);
      return true;
    }
    const imported = squadDeckToLocalDeck(shared, () => createNewCardSchedule(), Date.now());
    if (!setDecks((prev) => [imported, ...prev])) return false;
    setActiveDeckId(imported.id);
    setTab('decks');
    showToast(
      `Imported "${imported.title}" from ${imported.authorHandle} — ${imported.cards.length} cards${shared.truncated ? ' (link was capped)' : ''}!`,
    );
    return true;
  };

  const importSquadPayload = async (payload: string): Promise<boolean> => {
    const result = await decodeSquadPayload(payload);
    if (!result.ok) {
      showToast(result.error);
      return false;
    }
    return importSharedSquadDeck(result.deck);
  };

  const handleJoinSquad = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = classifySquadInput(squadInput);
    if (parsed.kind === 'empty' || parsed.kind === 'invalid') {
      showToast('Paste a Squad Share Link, or enter a Study-Squad code like RD-ANAT-7K2P.');
      return;
    }
    if (parsed.kind === 'link') {
      void importSquadPayload(parsed.payload).then((ok) => {
        if (ok) setSquadInput('');
      });
      return;
    }
    // Legacy short squad codes: open a deck you already have; never fabricate sample cards.
    const existing = decks.find((d) => d.shareCode.toUpperCase() === parsed.code);
    if (existing) {
      setActiveDeckId(existing.id);
      setSquadInput('');
      showToast(`Opened shared deck ${existing.title}`);
      return;
    }
    showToast(SQUAD_LEGACY_UNKNOWN_MESSAGE);
  };

  // Open a Squad Share Link (…/#squad=<payload>) and import the classmate's actual deck.
  const squadLinkHandled = useRef<string | null>(null);
  useEffect(() => {
    const consume = () => {
      const payload = readSquadPayloadFromLocation(window.location);
      if (!payload || squadLinkHandled.current === payload) return;
      squadLinkHandled.current = payload;
      void importSquadPayload(payload).finally(() => {
        try {
          const url = new URL(window.location.href);
          url.hash = '';
          window.history.replaceState(null, '', url.pathname + url.search);
        } catch {
          // ignore history errors
        }
      });
    };
    consume();
    window.addEventListener('hashchange', consume);
    return () => window.removeEventListener('hashchange', consume);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decks]);

  const handleShareSquadLink = async (deck: Deck) => {
    setSquadShareNotice(null);
    if (deck.cards.length === 0) {
      showToast('Add at least one card before sharing this deck.');
      return;
    }
    const { payload, includedCards, truncated } = await encodeSquadDeck(deck);
    const shareableCards = deck.cards.filter((c) => (c.front || '').trim() || (c.back || '').trim()).length;
    if (!payload || includedCards === 0 || payload.length > SQUAD_MAX_PAYLOAD_CHARS) {
      setSquadShareNotice({
        deckId: deck.id,
        tone: 'error',
        text: 'This deck could not be shared as a link because even one card is too long for a share link (24,000-character cap). Shorten the longest cards, or export Anki TSV instead.',
      });
      return;
    }
    const trimNotice = truncated
      ? `Trimmed to fit share link: ${includedCards} of ${shareableCards} cards are in this link (limit 300 cards / 24,000 characters). Split the deck to share the rest.`
      : null;
    const link = buildSquadShareLink(payload);
    const text = `Study "${deck.title}" with me on RecallDeck — ${includedCards} cards`;
    let outcome: 'shared' | 'copied' | 'cancelled' | 'failed' = 'failed';
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: `RecallDeck: ${deck.title}`, text, url: link });
        outcome = 'shared';
      } catch (err) {
        if ((err as { name?: string } | null)?.name === 'AbortError') outcome = 'cancelled';
      }
    }
    if (outcome === 'failed' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(`${text}\n${link}`);
        outcome = 'copied';
      } catch {
        outcome = 'failed';
      }
    }
    if (outcome === 'cancelled') return;
    if (trimNotice) setSquadShareNotice({ deckId: deck.id, tone: 'warn', text: trimNotice });
    if (outcome === 'failed') {
      setSquadLinkFallback({ deckId: deck.id, link });
      showToast('Copy the Squad Share Link below to send it to your squad.');
      return;
    }
    setSquadLinkFallback(null);
    showToast(
      trimNotice ?? `${outcome === 'shared' ? 'Shared' : 'Copied'} Squad Share Link for "${deck.title}" (${includedCards} cards${truncated ? ', link capped' : ''})`,
    );
  };

  const [shareFeedback, setShareFeedback] = useState<Record<string, 'Shared' | 'Copied'>>({});

  const handleShareCertificate = async (cert: MasteryCertificate) => {
    const outcome = await shareMasteryCertificate(cert);
    if (outcome === 'cancelled') return;
    if (outcome === 'shared' || outcome === 'copied') {
      const label = outcome === 'shared' ? 'Shared' : 'Copied';
      setShareFeedback((prev) => ({ ...prev, [cert.id]: label }));
      showToast(label);
      window.setTimeout(() => {
        setShareFeedback((prev) => {
          const next = { ...prev };
          delete next[cert.id];
          return next;
        });
      }, 1800);
      return;
    }
    showToast('Could not share this certificate. Use Copy Proof instead.');
  };

  const handleCopy = (key: string, text: string, label: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text);
    }
    setCopiedKey(key);
    showToast(`Copied ${label}`);
    window.setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleDownloadIcs = (deck: Deck) => {
    if (!hasPaidPass) {
      setCheckoutReq({ sku: 'exam_pack', contextLabel: 'Unlock .ics Exam Planner' });
      return;
    }
    const targetDate = deck.examDate || new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    const ics = buildExamIcs(deck, targetDate);
    if (!ics) return;
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${deck.shareCode.toLowerCase()}-exam-plan.ics`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Downloaded .ics study plan for ${targetDate}`);
  };

  const handleCheckoutComplete = async (result: {
    sku: PegPaySku;
    piTotal: string;
    piTxRef: string;
  }) => {
    const now = Date.now();
    if (result.sku === 'exam_pack' || result.sku === 'term_pass') {
      const days = result.sku === 'term_pass' ? 120 : 30;
      const saved = commitEntitlements((prev) => ({
        ...prev,
        tier: result.sku as 'exam_pack' | 'term_pass',
        expiresAt: now + days * 86_400_000,
      }));
      if (!saved) return;
      showToast(`${PEGPAY_ITEMS[result.sku].title} unlocked for ${days} days!`);
      return;
    }

    if (result.sku === 'mastery_badge') {
      const targetDeck = checkoutReq?.deck ?? decks[0];
      if (!targetDeck) return;
      const masteryPercent = Math.max(computeDeckMastery(targetDeck.cards), 80);
      const streakDays = Math.max(computeStreak(studyLog, now), 1);
      const digest = await generateMasteryDigest({
        learnerHandle: `@${session.username}`,
        deckTitle: targetDeck.title,
        masteryPercent,
        cardCount: targetDeck.cards.length,
        issuedAt: now,
      });
      const saved = commitEntitlements((prev) => ({
        ...prev,
        certificates: [
          {
            id: `cert-${now}`,
            deckId: targetDeck.id,
            deckTitle: targetDeck.title,
            learnerHandle: `@${session.username}`,
            masteryPercent,
            cardCount: targetDeck.cards.length,
            streakDays,
            issuedAt: now,
            digest,
            piTxRef: result.piTxRef,
          },
          ...prev.certificates,
        ],
      }));
      if (!saved) return;
      setTab('pi');
      showToast('Pi-Verified Mastery Certificate stamped!');
      return;
    }

    if (result.sku === 'squad_pass') {
      const targetDeck = checkoutReq?.deck ?? decks[0];
      if (!targetDeck) return;
      const deckSaved = setDecks((prev) =>
        prev.map((d) => (d.id === targetDeck.id ? { ...d, squadUnlocked: true } : d)),
      );
      const saved = commitEntitlements((prev) => ({
        ...prev,
        unlockedSquadCodes: Array.from(new Set([targetDeck.shareCode, ...prev.unlockedSquadCodes])),
      }));
      if (!saved || !deckSaved) return;
      showToast(`Study-Squad Pass unlocked for ${targetDeck.shareCode}!`);
      return;
    }

    if (result.sku === 'creator_tip') {
      const targetDeck = checkoutReq?.deck ?? decks[0];
      if (!targetDeck) return;
      const saved = commitEntitlements((prev) => ({
        ...prev,
        tips: [
          {
            id: `tip-${now}`,
            deckId: targetDeck.id,
            deckTitle: targetDeck.title,
            recipientHandle: targetDeck.authorHandle,
            piAmount: result.piTotal,
            sentAt: now,
            piTxRef: result.piTxRef,
          },
          ...prev.tips,
        ],
      }));
      if (!saved) return;
      showToast(`Sent ${formatPiAmount(result.piTotal)} tip to ${targetDeck.authorHandle} via non-custodial direct Pi checkout!`);
    }
  };

  return (
    <div className="min-h-dvh bg-[#F8F7F4] text-[#141824] pb-24">
      <div className="w-full max-w-[430px] mx-auto px-4 pt-4">
        {/* App Header */}
        <header className="flex items-center justify-between gap-2 pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandMark size={34} />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-base font-extrabold tracking-tight text-slate-900">
                  RecallDeck
                </span>
                {hasPaidPass && (
                  <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-xs font-bold text-indigo-800 uppercase">
                    {entitlements.tier === 'term_pass' ? 'Term Pass' : 'Exam Pack'}
                  </span>
                )}
              </div>
              <p className="text-xs font-medium text-slate-500 truncate">
                @{session.username} · {session.mode === 'pi_browser' ? 'Pi Browser' : 'Pi Preview'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <Link
              to="/support"
              aria-label="Support and feedback"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-600 hover:bg-slate-200/70"
            >
              <HelpCircle className="w-5 h-5" />
            </Link>
            <button
              type="button"
              onClick={onSignOut}
              aria-label="Sign out"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-600 hover:bg-slate-200/70"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Storage failure banner: shown when a save did not reach this device's storage */}
        {storageError && (
          <div
            role="alert"
            data-testid="storage-save-error"
            className="mb-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-800 flex items-start justify-between gap-2"
          >
            <span>{storageError}</span>
            <button
              type="button"
              onClick={() => setStorageError(null)}
              aria-label="Dismiss storage warning"
              className="min-h-[44px] min-w-[44px] -my-2 -mr-2 shrink-0 inline-flex items-center justify-center rounded-xl text-rose-700"
            >
              OK
            </button>
          </div>
        )}

        {/* Toast banner */}
        {toast && (
          <div
            role="status"
            className="mb-3 rounded-2xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white shadow-md flex items-center justify-between"
          >
            <span>{toast}</span>
          </div>
        )}

        {/* Practice test view */}
        {practiceDeck && !activeDeck ? (
          <PracticeTest
            deck={practiceDeck}
            onApplyMisses={(deckId, missed) => {
              let updated = 0;
              const saved = setDecks((prev) =>
                prev.map((d) => {
                  if (d.id !== deckId) return d;
                  const res = applyMissesToFsrs(d, missed);
                  updated = res.updated;
                  return res.deck;
                }),
              );
              return saved ? updated : -1;
            }}
            onExit={() => setPracticeDeckId(null)}
          />
        ) : activeDeck ? (
          <StudySession
            deck={activeDeck}
            hasPaidPass={hasPaidPass}
            onRateCard={handleRateCard}
            onOpenPassModal={() => setCheckoutReq({ sku: 'exam_pack' })}
            onStampCertificate={(deck) =>
              setCheckoutReq({
                sku: 'mastery_badge',
                deck,
                contextLabel: deck.title,
              })
            }
            onExit={() => setActiveDeckId(null)}
          />
        ) : (
          <>
            {/* TAB 1: DECKS */}
            {tab === 'decks' && (
              <div className="space-y-4">
                {/* Proactive Nudge */}
                <section className="rounded-3xl bg-indigo-600 text-white p-4 shadow-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wider text-indigo-200">
                        Next Smart Action
                      </p>
                      <h1 className="text-base font-extrabold mt-0.5 leading-snug">
                        {totalDue > 0
                          ? `${totalDue} cards due today — finish a 3-min sprint`
                          : 'All caught up! Add notes or run a cram drill'}
                      </h1>
                    </div>
                    <Sparkles className="w-5 h-5 text-indigo-200 shrink-0 mt-0.5" />
                  </div>
                  <div className="mt-3 flex gap-2">
                    {decks.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => setActiveDeckId(decks[0].id)}
                        data-testid="quick-study-btn"
                        className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-white px-3.5 text-xs font-bold text-indigo-700 hover:bg-indigo-50"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        Start FSRS Review
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setTab('create')}
                        className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-white px-3.5 text-xs font-bold text-indigo-700 hover:bg-indigo-50"
                      >
                        <Plus className="w-4 h-4" />
                        Create First Deck
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setTab('create')}
                      className="min-h-[44px] inline-flex items-center justify-center gap-1 rounded-xl bg-indigo-500/80 px-3.5 text-xs font-semibold text-white hover:bg-indigo-500"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Paste Notes
                    </button>
                  </div>
                </section>

                {/* 28-Day Heatmap */}
                <MasteryHeatmap studyLog={studyLog} />

                {/* Study-Squad Code Join */}
                <form
                  onSubmit={handleJoinSquad}
                  className="rounded-2xl border border-slate-200 bg-white p-3 flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={squadInput}
                    onChange={(e) => setSquadInput(e.target.value)}
                    placeholder="Paste Squad Share Link or code"
                    aria-label="Squad Share Link or Study-Squad code"
                    className="min-h-[44px] flex-1 min-w-0 rounded-xl bg-slate-50 border border-slate-200 px-3 text-xs font-medium text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="min-h-[44px] rounded-xl bg-slate-900 px-3.5 text-xs font-bold text-white hover:bg-slate-800 shrink-0"
                  >
                    Join
                  </button>
                </form>

                {/* Deck List or Empty State */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between px-0.5">
                    <h2 className="text-sm font-extrabold text-slate-900">
                      Your Decks ({decks.length})
                    </h2>
                    {decks.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setDecks([])}
                        className="min-h-[44px] px-2 text-xs font-medium text-slate-500 hover:text-rose-600"
                      >
                        Clear all
                      </button>
                    )}
                  </div>

                  {decks.length === 0 ? (
                    <div
                      className="rounded-3xl border-2 border-dashed border-slate-300 bg-white p-6 text-center space-y-3"
                      data-testid="empty-decks-state"
                    >
                      <Layers className="w-8 h-8 text-slate-400 mx-auto" />
                      <div>
                        <p className="text-sm font-bold text-slate-900">No study decks yet</p>
                        <p className="text-xs text-slate-500 mt-1">
                          Paste lecture notes to auto-generate cards in one tap, or load starter decks.
                        </p>
                      </div>
                      <div className="flex gap-2 justify-center pt-1">
                        <button
                          type="button"
                          onClick={() => setTab('create')}
                          className="min-h-[44px] rounded-xl bg-indigo-600 px-4 text-xs font-bold text-white hover:bg-indigo-700"
                        >
                          Paste Notes
                        </button>
                        <button
                          type="button"
                          onClick={() => setDecks(createStarterDecks())}
                          className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-4 text-xs font-bold text-slate-700 hover:bg-slate-100"
                        >
                          Load Starters
                        </button>
                      </div>
                    </div>
                  ) : (
                    decks.map((deck) => {
                      const due = deck.cards.filter((c) => isCardDue(c)).length;
                      const mastery = computeDeckMastery(deck.cards);
                      return (
                        <article
                          key={deck.id}
                          className="rounded-3xl border border-slate-200/90 bg-white p-4 shadow-xs space-y-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <span className="text-xs font-semibold text-indigo-700">
                                {deck.subject}
                              </span>
                              <h3 className="text-base font-bold text-slate-900 leading-snug">
                                {deck.title}
                              </h3>
                              <p className="text-xs text-slate-500 mt-0.5">
                                {deck.cards.length} cards · by {deck.authorHandle} ·{' '}
                                <span className="font-mono font-semibold text-slate-700">
                                  {deck.shareCode}
                                </span>
                              </p>
                            </div>
                            <span
                              className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${
                                due > 0
                                  ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                  : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              }`}
                            >
                              {due > 0 ? `${due} due` : 'Done'}
                            </span>
                          </div>

                          {/* Mastery bar */}
                          <div>
                            <div className="flex justify-between text-xs font-semibold text-slate-600 mb-1">
                              <span>Mastery</span>
                              <span className="tabular-nums">{mastery}%</span>
                            </div>
                            <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-emerald-500 transition-all"
                                style={{ width: `${mastery}%` }}
                              />
                            </div>
                          </div>

                          {/* Primary & Pi Utility actions */}
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setActiveDeckId(deck.id)}
                              data-testid={`study-deck-${deck.id}`}
                              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 text-xs font-bold text-white hover:bg-indigo-700"
                            >
                              <Play className="w-3.5 h-3.5 fill-current" />
                              Study Now
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleCopy(deck.id, deck.shareCode, `code ${deck.shareCode}`)
                              }
                              aria-label={`Copy share code ${deck.shareCode}`}
                              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                            >
                              {copiedKey === deck.id ? (
                                <Check className="w-4 h-4 text-emerald-600" />
                              ) : (
                                <Copy className="w-4 h-4" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadIcs(deck)}
                              aria-label="Download exam calendar .ics"
                              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                            >
                              <Calendar className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleShareSquadLink(deck)}
                              aria-label={`Share Squad Link for ${deck.title}`}
                              data-testid={`share-squad-${deck.id}`}
                              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                            >
                              <Share2 className="w-4 h-4" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDecks((prev) => prev.filter((item) => item.id !== deck.id))
                              }
                              aria-label={`Delete ${deck.title}`}
                              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-500 hover:text-rose-600 hover:bg-rose-50"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>

                          {squadShareNotice?.deckId === deck.id && (
                            <p
                              role={squadShareNotice.tone === 'error' ? 'alert' : 'status'}
                              data-testid={`squad-share-notice-${deck.id}`}
                              className={`rounded-xl border p-2 text-xs font-semibold ${
                                squadShareNotice.tone === 'error'
                                  ? 'border-rose-200 bg-rose-50 text-rose-800'
                                  : 'border-amber-200 bg-amber-50 text-amber-900'
                              }`}
                            >
                              {squadShareNotice.text}
                            </p>
                          )}

                          {squadLinkFallback?.deckId === deck.id && (
                            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-2 space-y-1">
                              <label
                                htmlFor={`squad-link-${deck.id}`}
                                className="block text-xs font-semibold text-emerald-900"
                              >
                                Squad Share Link ({deck.cards.length} cards)
                              </label>
                              <input
                                id={`squad-link-${deck.id}`}
                                readOnly
                                value={squadLinkFallback.link}
                                onFocus={(e) => e.currentTarget.select()}
                                className="min-h-[44px] w-full min-w-0 rounded-lg border border-emerald-200 bg-white px-2 text-xs text-slate-800"
                              />
                            </div>
                          )}

                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => setPracticeDeckId(deck.id)}
                              data-testid={`practice-deck-${deck.id}`}
                              className="min-h-[44px] inline-flex items-center justify-center gap-1 rounded-xl border border-indigo-200 bg-indigo-50 px-2 text-xs font-bold text-indigo-800"
                            >
                              <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
                              Practice Test
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadCramSheet(deck)}
                              data-testid={`cram-sheet-${deck.id}`}
                              className="min-h-[44px] inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2 text-xs font-bold text-slate-700"
                            >
                              <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                              Cram Sheet
                            </button>
                          </div>

                          {/* Quick Pi utility row */}
                          <div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-slate-100">
                            <button
                              type="button"
                              onClick={() =>
                                setCheckoutReq({
                                  sku: 'mastery_badge',
                                  deck,
                                  contextLabel: deck.title,
                                })
                              }
                              className="min-h-[44px] inline-flex items-center justify-center gap-1 rounded-xl bg-indigo-50/70 px-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
                            >
                              <Award className="w-3.5 h-3.5 shrink-0" />
                              Certify
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setCheckoutReq({
                                  sku: 'squad_pass',
                                  deck,
                                  contextLabel: `Squad ${deck.shareCode}`,
                                })
                              }
                              className="min-h-[44px] inline-flex items-center justify-center gap-1 rounded-xl bg-emerald-50/70 px-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                            >
                              <Users className="w-3.5 h-3.5 shrink-0" />
                              {deck.squadUnlocked ? 'Squad On' : 'Squad Pass'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setCheckoutReq({
                                  sku: 'creator_tip',
                                  deck,
                                  contextLabel: `Tip ${deck.authorHandle}`,
                                })
                              }
                              className="min-h-[44px] inline-flex items-center justify-center gap-1 rounded-xl bg-amber-50/80 px-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                            >
                              <Gift className="w-3.5 h-3.5 shrink-0" />
                              Tip in Pi
                            </button>
                          </div>
                        </article>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* TAB 2: ONE-TAP NOTES-TO-DECK GENERATOR */}
            {tab === 'create' && (
              <>
              <form onSubmit={handleCreateDeck} className="space-y-4">
                <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
                  <div>
                    <h1 className="text-base font-extrabold text-slate-900">
                      1-Tap Notes-to-Deck Generator
                    </h1>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Paste bullets, <code className="font-mono">Term: Definition</code>,{' '}
                      <code className="font-mono">Q:/A:</code>, or{' '}
                      <code className="font-mono">{'{{cloze}}'}</code> sentences.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5">
                    <input
                      type="text"
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder="Deck title (e.g. Organic Chemistry Midterm)"
                      className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={newSubject}
                        onChange={(e) => setNewSubject(e.target.value)}
                        placeholder="Subject"
                        className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
                      />
                      <input
                        type="date"
                        value={newExamDate}
                        onChange={(e) => setNewExamDate(e.target.value)}
                        aria-label="Exam date"
                        className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-700">Raw Study Notes</span>
                    <button
                      type="button"
                      onClick={() => {
                        setNotesInput(SAMPLE_LECTURE_NOTES);
                        if (!newTitle) setNewTitle('Cell Biology Lecture 4');
                        if (!newSubject) setNewSubject('Biology');
                      }}
                      className="min-h-[44px] px-2 text-xs font-bold text-indigo-700 hover:underline"
                    >
                      Paste sample notes
                    </button>
                  </div>

                  <textarea
                    rows={7}
                    value={notesInput}
                    onChange={(e) => setNotesInput(e.target.value)}
                    placeholder="Mitochondria: Powerhouse of the cell&#10;The {{sinoatrial node}} is the heart's natural pacemaker"
                    className="w-full rounded-2xl border border-slate-300 bg-slate-50 p-3 text-xs leading-relaxed text-slate-900 font-mono focus:border-indigo-500 focus:bg-white focus:outline-none"
                  />

                  <div className="flex items-center justify-between rounded-xl bg-indigo-50/70 px-3 py-2 text-xs">
                    <span className="font-semibold text-indigo-900">
                      Detected {parsedDrafts.length} flashcards
                    </span>
                    <span className="text-indigo-700">
                      {parsedDrafts.filter((d) => d.kind === 'cloze').length} cloze ·{' '}
                      {parsedDrafts.filter((d) => d.kind === 'basic').length} Q&amp;A
                    </span>
                  </div>

                  <button
                    type="submit"
                    data-testid="build-deck-btn"
                    className="w-full min-h-[48px] rounded-2xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white shadow-xs hover:bg-indigo-700"
                  >
                    Build Deck &amp; Start Studying
                  </button>
                </section>

                {/* Live card preview */}
                {parsedDrafts.length > 0 && (
                  <section className="space-y-2">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 px-1">
                      Card Preview
                    </h2>
                    {parsedDrafts.slice(0, 5).map((card, i) => (
                      <div
                        key={`${card.front}-${i}`}
                        className="rounded-2xl border border-slate-200 bg-white p-3 text-xs space-y-1"
                      >
                        <p className="font-bold text-slate-900">{card.front}</p>
                        <p className="text-emerald-700 font-medium">{card.back}</p>
                      </div>
                    ))}
                  </section>
                )}
              </form>
              <DeckImportPanel
                onImport={(title, subject, cards) => {
                  const deck = importedCardsToDeck(title, subject, cards, '@' + session.username);
                  if (!setDecks((prev) => [deck, ...prev])) return false;
                  setTab('decks');
                  showToast('Imported "' + deck.title + '" with ' + deck.cards.length + ' cards.');
                  return true;
                }}
              />
              </>
            )}

            {/* TAB 3: PI UTILITY HUB (PASSES, CERTIFICATES, STUDY SQUAD) */}
            {tab === 'pi' && (
              <div className="space-y-4">
                {/* Quote error banner with retry (Error State) */}
                {quoteError && (
                  <div
                    className="rounded-2xl border border-amber-200 bg-amber-50 p-3 flex items-center justify-between gap-2 text-xs text-amber-900"
                    data-testid="quote-fallback-banner"
                  >
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                      <span>
                        Showing {quoteBook?.origin === 'cached' ? 'cached' : 'reference'} Pi quotes while live PegPay reconnects.
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void loadQuotes()}
                      className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl bg-white border border-amber-300 text-amber-900 shrink-0"
                      aria-label="Retry live Pi quotes"
                    >
                      <RefreshCw className={`w-4 h-4 ${quotesLoading ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                )}

                {/* Loading skeleton state */}
                {quotesLoading && !quoteBook ? (
                  <div className="space-y-3" data-testid="quotes-loading-skeleton">
                    {[1, 2].map((n) => (
                      <div
                        key={n}
                        className="h-36 rounded-3xl bg-slate-200/70 animate-pulse border border-slate-200"
                      />
                    ))}
                  </div>
                ) : (
                  <>
                    {/* One-Time Study Passes */}
                    <section className="space-y-3">
                      <div className="flex items-center justify-between px-0.5">
                        <h1 className="text-sm font-extrabold text-slate-900">
                          One-Time Pi Study Passes
                        </h1>
                        <span className="text-xs font-medium text-slate-500">
                          Powered by PegPay
                        </span>
                      </div>

                      {(['exam_pack', 'term_pass'] as PegPaySku[]).map((sku) => {
                        const spec = PEGPAY_ITEMS[sku];
                        const q = quoteBook?.quotes[sku];
                        const active = entitlements.tier === sku;
                        return (
                          <div
                            key={sku}
                            className={`rounded-3xl border p-4 bg-white shadow-xs space-y-3 ${
                              sku === 'term_pass'
                                ? 'border-indigo-300 ring-1 ring-indigo-100'
                                : 'border-slate-200'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <span className="text-xs font-semibold text-indigo-700">
                                  {spec.durationLabel}
                                </span>
                                <h2 className="text-base font-extrabold text-slate-900">
                                  {spec.title}
                                </h2>
                              </div>
                              <div className="text-right">
                                <span
                                  className="text-lg font-extrabold text-indigo-700 tabular-nums"
                                  data-testid={`pi-price-${sku}`}
                                >
                                  {q ? formatPiAmount(q.piSubtotal) : '—'}
                                </span>
                                <p className="text-xs text-slate-500">Pi only · One-time</p>
                              </div>
                            </div>

                            <ul className="space-y-1.5 text-xs text-slate-600">
                              {spec.highlights.map((h) => (
                                <li key={h} className="flex items-start gap-2">
                                  <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                                  <span>{h}</span>
                                </li>
                              ))}
                            </ul>

                            <button
                              type="button"
                              onClick={() => setCheckoutReq({ sku })}
                              disabled={active}
                              className={`w-full min-h-[44px] rounded-xl text-xs font-bold transition ${
                                active
                                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                  : 'bg-indigo-600 text-white hover:bg-indigo-700'
                              }`}
                            >
                              {active ? 'Active on your account' : `Unlock ${spec.title} in Pi`}
                            </button>
                          </div>
                        );
                      })}
                    </section>

                    {/* Pi-Verified Mastery Certificates */}
                    <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Award className="w-5 h-5 text-indigo-600" />
                          <div>
                            <h2 className="text-sm font-extrabold text-slate-900">
                              Pi-Verified Mastery Certificates
                            </h2>
                            <p className="text-xs text-slate-500">
                              Tamper-evident SHA-256 Proof-of-Study ·{' '}
                              {quoteBook?.quotes.mastery_badge ? formatPiAmount(quoteBook.quotes.mastery_badge.piSubtotal) : ''}
                            </p>
                          </div>
                        </div>
                      </div>

                      {entitlements.certificates.length === 0 ? (
                        <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3.5 text-xs text-slate-600 space-y-2.5">
                          <p>
                            Finish a deck sprint or 14-day streak to stamp a verifiable Proof-of-Study certificate backed by Pi.
                          </p>
                          {decks[0] && (
                            <button
                              type="button"
                              onClick={() =>
                                setCheckoutReq({
                                  sku: 'mastery_badge',
                                  deck: decks[0],
                                  contextLabel: decks[0].title,
                                })
                              }
                              className="w-full min-h-[44px] rounded-xl bg-indigo-600 px-3 text-xs font-bold text-white hover:bg-indigo-700"
                            >
                              Stamp Certificate for {decks[0].title}
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          {entitlements.certificates.map((cert) => (
                            <div
                              key={cert.id}
                              className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-3.5 space-y-1.5"
                            >
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-extrabold text-emerald-900">
                                  {cert.deckTitle}
                                </span>
                                <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-xs font-bold text-white">
                                  {cert.masteryPercent}% Mastered
                                </span>
                              </div>
                              <p className="text-xs text-slate-600">
                                {cert.learnerHandle} · {cert.cardCount} cards · {cert.streakDays}d streak
                              </p>
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                <code className="min-w-0 flex-1 text-xs font-mono font-bold text-indigo-800 truncate">
                                  {cert.digest}
                                </code>
                                <div className="flex shrink-0 items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleShareCertificate(cert)}
                                  aria-label={'Share Pi-Verified Mastery Certificate for ' + cert.deckTitle}
                                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-xl bg-emerald-700 px-2.5 text-xs font-semibold text-white shrink-0"
                                >
                                  <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  {shareFeedback[cert.id] ?? 'Share'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleCopy(cert.id, cert.digest, 'proof digest')}
                                  className="min-h-[44px] px-2.5 rounded-xl bg-white border border-emerald-300 text-xs font-semibold text-emerald-900 shrink-0"
                                >
                                  Copy Proof
                                </button>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    {/* Creator Tips & Study Squads summary */}
                    <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-xs space-y-2">
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-emerald-600" />
                        <h2 className="text-xs font-extrabold text-slate-900">
                          Study-Squad Passes &amp; Creator Tips
                        </h2>
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        Study-Squad Pass / Sponsor-a-Study-Table unlocks shared class decks ({quoteBook?.quotes.squad_pass ? formatPiAmount(quoteBook.quotes.squad_pass.piSubtotal) : '—'}) through non-custodial direct Pi checkout. Thank deck creators directly ({quoteBook?.quotes.creator_tip ? formatPiAmount(quoteBook.quotes.creator_tip.piSubtotal) : '—'}) from any deck card with non-custodial direct Pi checkout. RecallDeck never holds Pi.
                      </p>
                      {entitlements.tips.length > 0 && (
                        <p className="text-xs font-semibold text-emerald-700">
                          {entitlements.tips.length} creator tip(s) sent in Pi.
                        </p>
                      )}
                    </section>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Bottom Tab Navigation (Phone-Native) */}
      {!activeDeck && (
        <nav
          aria-label="Primary navigation"
          className="fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-sm border-t border-slate-200 no-print"
        >
          <div className="max-w-[430px] mx-auto grid grid-cols-3 px-2 py-1.5">
            {(
              [
                { id: 'decks' as Tab, label: 'Decks', icon: BookOpen },
                { id: 'create' as Tab, label: 'Notes→Deck', icon: Plus },
                { id: 'pi' as Tab, label: 'Pi Utility', icon: Award },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const isActive = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  data-testid={`tab-${item.id}`}
                  className={`min-h-[48px] rounded-2xl flex flex-col items-center justify-center gap-0.5 text-xs font-bold transition ${
                    isActive
                      ? 'text-indigo-700 bg-indigo-50/80'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}

      {/* PegPay Checkout Modal */}
      {checkoutReq && quoteBook && (
        <PegPayCheckoutModal
          sku={checkoutReq.sku}
          quote={quoteBook.quotes[checkoutReq.sku]}
          contextLabel={checkoutReq.contextLabel}
          onRefreshQuote={loadQuotes}
          onComplete={(res) => {
            void handleCheckoutComplete(res);
          }}
          onClose={() => setCheckoutReq(null)}
        />
      )}
    </div>
  );
}
