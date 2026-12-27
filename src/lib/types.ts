export type CardState = 'new' | 'learning' | 'review' | 'relearning';
export type Rating = 1 | 2 | 3 | 4; // 1=Again, 2=Hard, 3=Good, 4=Easy

export interface CardSchedule {
  state: CardState;
  stability: number; // days
  difficulty: number; // 1..10
  reps: number;
  lapses: number;
  dueAt: number; // epoch ms
  lastReviewedAt?: number;
}

export interface Flashcard {
  id: string;
  front: string;
  back: string;
  kind: 'basic' | 'cloze';
  schedule: CardSchedule;
}

export interface Deck {
  id: string;
  title: string;
  subject: string;
  authorHandle: string;
  shareCode: string;
  examDate?: string; // YYYY-MM-DD
  createdAt: number;
  updatedAt: number;
  squadUnlocked?: boolean;
  importedFromSquad?: boolean;
  cards: Flashcard[];
}

export interface MasteryCertificate {
  id: string;
  deckId: string;
  deckTitle: string;
  learnerHandle: string;
  masteryPercent: number;
  cardCount: number;
  streakDays: number;
  issuedAt: number;
  digest: string; // SHA-256 hex prefix
  piTxRef: string;
}

export interface CreatorTipRecord {
  id: string;
  deckId: string;
  deckTitle: string;
  recipientHandle: string;
  piAmount: string;
  sentAt: number;
  piTxRef: string;
}

export type PassTier = 'free' | 'exam_pack' | 'term_pass';

export interface UserEntitlements {
  tier: PassTier;
  expiresAt?: number;
  unlockedSquadCodes: string[];
  certificates: MasteryCertificate[];
  tips: CreatorTipRecord[];
}

export interface PiUserSession {
  uid: string;
  username: string;
  mode: 'pi_browser' | 'preview';
  signedInAt: number;
}

export type PegPaySku =
  | 'exam_pack'
  | 'term_pass'
  | 'mastery_badge'
  | 'squad_pass'
  | 'creator_tip';

export type RateSource = 'pegpay' | 'last_known' | 'fallback';
export type QuoteOrigin = 'live' | 'cached' | 'reference';

export interface LiveQuote {
  sku: PegPaySku;
  piSubtotal: string;
  piNetworkFee: string;
  piTotal: string;
  rateSource: RateSource;
  expiresAt: number;
}

export interface QuoteBook {
  origin: QuoteOrigin;
  quotes: Record<PegPaySku, LiveQuote>;
  fetchedAt: number;
}

export interface StudyLogMap {
  [yyyyMmDd: string]: number; // cards reviewed that day
}

export interface PendingPaymentUnlock {
  id: string;
  sku: PegPaySku;
  piTotal: string;
  piTxRef: string;
  recordedAt: number;
  deckId?: string;
  deckTitle?: string;
  shareCode?: string;
  recipientHandle?: string;
  learnerHandle?: string;
  masteryPercent?: number;
  cardCount?: number;
  streakDays?: number;
}
