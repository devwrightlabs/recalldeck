import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, ChevronDown, ChevronUp, MessageSquareHeart, ShieldCheck } from 'lucide-react';
import { BrandMark } from '../components/BrandMark';

const TOPICS = ['Study Mode Idea', 'Bug Report', 'Pi Checkout Help', 'Deck Import'];

const FAQS = [
  {
    q: 'Are core flashcards and spaced repetition really free?',
    a: 'Yes. Creating decks, 1-tap notes-to-deck parsing, FSRS-lite spaced repetition, and cram practice never sit behind a monthly subscription.',
  },
  {
    q: 'How does Pi checkout work in RecallDeck?',
    a: 'Every pass, Mastery Certificate stamp, Study-Squad unlock, and Creator Tip uses the public PegPay SDK pattern—strictly non-custodial, priced in Pi at checkout, and never auto-renewing.',
  },
  {
    q: 'Can I export my decks if I want offline backups?',
    a: 'Yes. Exam Pack and Term Pass unlock instant CSV, Anki-compatible TSV, and .ics exam study calendar exports so your study data always belongs to you.',
  },
];

export function SupportPage() {
  const [topic, setTopic] = useState(TOPICS[0]);
  const [message, setMessage] = useState('');
  const [ticketId, setTicketId] = useState<string | null>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = message.trim();
    if (trimmed.length < 6) {
      setError('Please write at least a short sentence so we can help.');
      return;
    }
    setError(null);
    const id = `RD-SUP-${Date.now().toString(36).toUpperCase().slice(-5)}`;
    try {
      const existing = JSON.parse(localStorage.getItem('recalldeck_feedback_v1') || '[]') as unknown[];
      localStorage.setItem(
        'recalldeck_feedback_v1',
        JSON.stringify([{ id, topic, message: trimmed, at: Date.now() }, ...existing].slice(0, 20)),
      );
    } catch {
      // ignore storage error
    }
    setTicketId(id);
    setMessage('');
  };

  return (
    <div className="min-h-dvh bg-[#F8F7F4] text-[#141824]">
      <main className="w-full max-w-[430px] mx-auto px-4 pt-5 pb-12 space-y-5">
        <header className="flex items-center justify-between">
          <Link
            to="/"
            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl px-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-200/70"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to RecallDeck
          </Link>
          <BrandMark size={30} />
        </header>

        <section className="rounded-3xl bg-white border border-slate-200 p-5 shadow-xs space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <MessageSquareHeart className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold text-slate-900">Support &amp; Feedback Hub</h1>
              <p className="text-xs text-slate-500">Tell us what would make studying faster for you</p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {TOPICS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTopic(t)}
                className={`min-h-[44px] rounded-xl px-3 text-xs font-semibold border transition ${
                  topic === t
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          {ticketId ? (
            <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 space-y-2 text-center">
              <CheckCircle2 className="w-7 h-7 text-emerald-600 mx-auto" />
              <p className="text-sm font-bold text-emerald-900">Feedback logged — thank you!</p>
              <p className="text-xs text-emerald-800">
                Reference ID: <span className="font-mono font-bold">{ticketId}</span>
              </p>
              <button
                type="button"
                onClick={() => setTicketId(null)}
                className="min-h-[44px] rounded-xl bg-white border border-emerald-300 px-4 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                Send another note
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3">
              <label className="block">
                <span className="text-xs font-semibold text-slate-700">Your note ({topic})</span>
                <textarea
                  rows={4}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Share a bug, missing study feature, or Pi checkout question…"
                  className="mt-1.5 w-full rounded-2xl border border-slate-300 bg-slate-50/70 p-3 text-sm text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
                />
              </label>
              {error && <p className="text-xs font-medium text-rose-700">{error}</p>}
              <button
                type="submit"
                className="w-full min-h-[48px] rounded-2xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white hover:bg-indigo-700"
              >
                Submit Feedback
              </button>
            </form>
          )}
        </section>

        {/* FAQ */}
        <section className="rounded-3xl bg-white border border-slate-200 p-5 shadow-xs space-y-2.5">
          <h2 className="text-sm font-extrabold text-slate-900">Quick Answers</h2>
          {FAQS.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div key={item.q} className="rounded-2xl border border-slate-200/80 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                  className="w-full min-h-[48px] px-3.5 py-3 flex items-center justify-between gap-2 text-left text-xs font-bold text-slate-900 bg-slate-50/60"
                >
                  <span>{item.q}</span>
                  {isOpen ? <ChevronUp className="w-4 h-4 shrink-0" /> : <ChevronDown className="w-4 h-4 shrink-0" />}
                </button>
                {isOpen && <p className="px-3.5 py-3 text-xs leading-relaxed text-slate-600 bg-white">{item.a}</p>}
              </div>
            );
          })}
        </section>

        <footer className="text-center text-xs text-slate-500 flex items-center justify-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
          <span>RecallDeck by DevWright Labs · Powered by PegPay</span>
        </footer>
      </main>
    </div>
  );
}
