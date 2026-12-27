import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Award, Brain, CheckCircle2, FileText, HelpCircle, ShieldCheck, Users } from 'lucide-react';
import { BrandMark } from '../components/BrandMark';

interface LandingPageProps {
  onSignIn: () => Promise<void>;
  signOutWarning?: string | null;
  onDismissSignOutWarning?: () => void;
}

export function LandingPage({
  onSignIn,
  signOutWarning,
  onDismissSignOutWarning,
}: LandingPageProps) {
  const [signingIn, setSigningIn] = useState(false);

  const handleClick = async () => {
    if (signingIn) return;
    setSigningIn(true);
    try {
      await onSignIn();
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-dvh bg-[#F8F7F4] text-[#141824] flex flex-col">
      <main className="w-full max-w-[430px] mx-auto px-4 pt-6 pb-10 flex-1 flex flex-col">
        {/* Header */}
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <BrandMark size={38} />
            <div>
              <span className="text-lg font-extrabold tracking-tight text-slate-900 block leading-none">
                RecallDeck
              </span>
              <span className="text-xs font-medium text-slate-500">
                Smart Flashcards · Free Core Study
              </span>
            </div>
          </div>
          <Link
            to="/support"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center gap-1 rounded-xl px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-200/70"
          >
            <HelpCircle className="w-4 h-4" />
            <span>Support</span>
          </Link>
        </header>

        {signOutWarning && (
          <div
            role="alert"
            data-testid="signout-warning"
            className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-900 flex items-start justify-between gap-2"
          >
            <span>{signOutWarning}</span>
            {onDismissSignOutWarning && (
              <button
                type="button"
                onClick={onDismissSignOutWarning}
                aria-label="Dismiss sign-out warning"
                className="min-h-[44px] min-w-[44px] -my-2 -mr-2 shrink-0 inline-flex items-center justify-center rounded-xl text-amber-900"
              >
                OK
              </button>
            )}
          </div>
        )}

        {/* Problem-first Hero */}
        <section className="mt-7 rounded-3xl bg-white border border-slate-200/90 p-5 shadow-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-semibold text-emerald-800">
            <CheckCircle2 className="w-3.5 h-3.5" />
            Core study modes stay free forever
          </span>

          <h1 className="mt-3.5 text-[26px] font-extrabold leading-[1.16] tracking-tight text-slate-900">
            Stop hitting study paywalls the night before your exam.
          </h1>

          <p className="mt-3 text-[15px] leading-relaxed text-slate-600">
            Most flashcard apps lock spaced repetition behind monthly subscriptions or bury you in clunky setup. Paste messy notes into RecallDeck, flip with FSRS-lite scheduling in seconds, and only pay one-time in Pi when you want exam power tools or proof-of-study badges.
          </p>

          {/* Single Sign in with Pi button */}
          <div className="mt-5">
            <button
              type="button"
              onClick={handleClick}
              disabled={signingIn}
              data-testid="sign-in-with-pi-btn"
              className="w-full min-h-[52px] rounded-2xl bg-indigo-600 px-5 py-3.5 text-base font-bold text-white shadow-sm hover:bg-indigo-700 active:scale-[0.99] transition disabled:opacity-60"
            >
              {signingIn ? 'Connecting with Pi…' : 'Sign in with Pi'}
            </button>
            <p className="mt-2.5 text-center text-xs text-slate-500">
              No email, no passwords, no auto-renewing subscriptions.
            </p>
          </div>
        </section>

        {/* Concrete Problem -> Solution cards */}
        <section className="mt-5 space-y-3" aria-label="What RecallDeck solves">
          <div className="rounded-2xl bg-white border border-slate-200/80 p-4 flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">1-Tap Notes-to-Deck Generator</h2>
              <p className="text-xs leading-relaxed text-slate-600 mt-0.5">
                Paste raw lecture bullets, Q/A pairs, spreadsheet rows, or {'{{cloze}}'} blanks—RecallDeck builds a ready-to-study deck immediately.
              </p>
            </div>
          </div>

          <div className="rounded-2xl bg-white border border-slate-200/80 p-4 flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
              <Brain className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">FSRS-Lite Spaced Repetition, Free</h2>
              <p className="text-xs leading-relaxed text-slate-600 mt-0.5">
                Swipe or tap Again / Hard / Good / Easy with real interval previews and a 28-day mastery heatmap—no paywall on core learning.
              </p>
            </div>
          </div>

          <div className="rounded-2xl bg-white border border-slate-200/80 p-4 flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
              <Award className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Pi-Verified Proof-of-Study &amp; Study Squads</h2>
              <p className="text-xs leading-relaxed text-slate-600 mt-0.5">
                Stamp tamper-evident SHA-256 Mastery Certificates, unlock shared class deck codes, tip deck creators directly in Pi, or grab a one-time Exam Pack.
              </p>
            </div>
          </div>

          <div className="rounded-2xl bg-white border border-slate-200/80 p-4 flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Shareable Class Decks &amp; Offline Escape Hatch</h2>
              <p className="text-xs leading-relaxed text-slate-600 mt-0.5">
                Export your cards anytime to CSV, Anki TSV, or exam-date .ics study reminders—your notes never get held hostage.
              </p>
            </div>
          </div>
        </section>

        {/* Footer */}
        <footer className="mt-8 pt-5 border-t border-slate-200/80 text-center space-y-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <span>Strictly non-custodial · Powered by PegPay</span>
          </div>
          <p className="text-xs text-slate-500">
            DevWright Labs · Independent software for the Pi ecosystem.
          </p>
        </footer>
      </main>
    </div>
  );
}
