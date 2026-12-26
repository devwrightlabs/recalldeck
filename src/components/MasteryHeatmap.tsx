import { Flame } from 'lucide-react';
import { computeStreak, todayKey } from '../lib/storage';
import type { StudyLogMap } from '../lib/types';

interface MasteryHeatmapProps {
  studyLog: StudyLogMap;
}

export function MasteryHeatmap({ studyLog }: MasteryHeatmapProps) {
  const now = Date.now();
  const dayMs = 86_400_000;
  const streak = computeStreak(studyLog, now);

  // Build last 28 days (oldest -> today)
  const cells = Array.from({ length: 28 }, (_, idx) => {
    const offset = 27 - idx;
    const key = todayKey(now - offset * dayMs);
    const count = studyLog[key] ?? 0;
    return { key, count, isToday: offset === 0 };
  });

  const total28 = cells.reduce((sum, c) => sum + c.count, 0);

  const tone = (count: number) => {
    if (count === 0) return 'bg-slate-200/80';
    if (count < 6) return 'bg-emerald-200';
    if (count < 14) return 'bg-emerald-400';
    return 'bg-emerald-600';
  };

  return (
    <section
      aria-label="Study activity heatmap"
      className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs"
    >
      <div className="flex items-center justify-between gap-2 mb-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            28-Day Recall Heatmap
          </p>
          <p className="text-sm font-medium text-slate-700 mt-0.5">
            {total28} cards reviewed · last 4 weeks
          </p>
        </div>
        <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 border border-amber-200 px-3 py-1.5 text-amber-800 font-semibold text-xs">
          <Flame className="w-3.5 h-3.5 text-amber-500" />
          <span>{streak}d streak</span>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1.5" role="grid" aria-label="28 days of study activity">
        {cells.map((cell) => (
          <div
            key={cell.key}
            title={`${cell.key}: ${cell.count} cards reviewed`}
            className={`h-6 rounded-md transition-colors ${tone(cell.count)} ${
              cell.isToday ? 'ring-2 ring-indigo-500 ring-offset-1' : ''
            }`}
          />
        ))}
      </div>

      <div className="mt-2.5 flex items-center justify-between text-xs text-slate-500">
        <span>4 weeks ago</span>
        <div className="flex items-center gap-1">
          <span>Less</span>
          <span className="w-2.5 h-2.5 rounded-xs bg-slate-200/80" />
          <span className="w-2.5 h-2.5 rounded-xs bg-emerald-200" />
          <span className="w-2.5 h-2.5 rounded-xs bg-emerald-400" />
          <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600" />
          <span>More</span>
        </div>
        <span>Today</span>
      </div>
    </section>
  );
}
