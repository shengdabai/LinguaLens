import React from 'react';
import { Trophy, CheckCircle2, Circle, Star, ExternalLink, Sparkles } from 'lucide-react';
import { Quest } from '../../types';

interface QuestDashboardProps {
  quests: Quest[];
  xp: number;
  level: number;
}

export const QuestDashboard: React.FC<QuestDashboardProps> = ({ quests, xp, level }) => {
  const completed = quests.filter((q) => q.completed).length;
  const xpToNextLevel = 500;
  const xpInCurrentLevel = xp % xpToNextLevel;

  return (
    <div className="space-y-4 px-4 py-4 max-w-2xl mx-auto">
      {/* Level & XP card */}
      <div className="bg-gradient-to-br from-brand-600 to-brand-700 rounded-2xl p-5 text-white shadow-lg shadow-brand-500/20 overflow-hidden">
        <div className="flex items-center justify-between mb-3 gap-3">
          <div className="min-w-0">
            <p className="text-brand-200 text-xs font-semibold tracking-wide mb-0.5">Current Level</p>
            <div className="flex items-baseline gap-2">
              <span className="text-4xl font-bold">{level}</span>
              <span className="text-brand-300 text-sm">/ ∞</span>
            </div>
          </div>
          <div className="flex-shrink-0 w-16 h-16 rounded-2xl bg-white/20 flex items-center justify-center">
            <Star size={32} className="text-yellow-300" fill="currentColor" />
          </div>
        </div>
        <div className="space-y-1">
          <div className="flex justify-between text-xs text-brand-200 gap-1">
            <span>{xpInCurrentLevel} XP</span>
            <span>{xpToNextLevel} XP to next level</span>
          </div>
          <div className="h-2 bg-white/20 rounded-full overflow-hidden">
            <div
              className="h-full bg-white rounded-full transition-all duration-700"
              style={{ width: `${Math.min((xpInCurrentLevel / xpToNextLevel) * 100, 100)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Daily quests */}
      <div className="bg-white dark:bg-[#1E1E1E] rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Trophy size={18} className="text-yellow-500" />
            <h3 className="font-bold text-slate-800 dark:text-slate-200">Daily Quests</h3>
          </div>
          <span className="text-xs font-medium text-slate-400">
            {completed}/{quests.length} done
          </span>
        </div>

        <div className="divide-y divide-slate-50 dark:divide-slate-800">
          {quests.map((quest) => (
            <div
              key={quest.id}
              className={`flex items-center px-5 py-3.5 transition-colors ${
                quest.completed ? 'bg-green-50/50 dark:bg-green-900/20' : 'hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <div className="flex-shrink-0 mr-3">
                {quest.completed ? (
                  <CheckCircle2 size={20} className="text-green-500" />
                ) : (
                  <Circle size={20} className="text-slate-300" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <h4
                  className={`text-sm font-semibold truncate ${
                    quest.completed ? 'text-slate-400 line-through decoration-slate-300' : 'text-slate-800 dark:text-slate-200'
                  }`}
                >
                  {quest.title}
                </h4>
                <p className="text-xs text-slate-500 truncate">{quest.description}</p>
                {quest.totalRequired && quest.totalRequired > 1 && (
                  <div className="mt-1.5">
                    <div className="h-1 bg-slate-100 rounded-full overflow-hidden w-24">
                      <div
                        className="h-full bg-brand-400 rounded-full transition-all"
                        style={{
                          width: `${Math.min(((quest.progress || 0) / quest.totalRequired) * 100, 100)}%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
              <div className="flex-shrink-0 ml-2">
                <span
                  className={`text-xs font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${
                    quest.completed
                      ? 'bg-green-100 text-green-600'
                      : 'bg-yellow-50 text-yellow-600 border border-yellow-100'
                  }`}
                >
                  +{quest.xpReward} XP
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Non-intrusive value card */}
      <div className="bg-white dark:bg-[#1E1E1E] rounded-2xl border border-slate-100 dark:border-slate-800 p-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <Sparkles size={16} className="text-brand-600 mt-0.5 shrink-0" />
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">
              Accelerate Your Mandarin Routine
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Add curated HSK 1–6 decks &amp; tone drills with the $19 Study Pack, or book Z-Turns 1v1 Business Chinese ($119).
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          <a
            href="https://zturnsgo.com/pricing?pack=lingualens-study-pack&utm_source=lingualens"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-3 py-2 min-h-[40px] rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 transition-colors"
          >
            Study Pack ($19) <ExternalLink size={11} />
          </a>
          <a
            href="https://zturnsgo.com/?utm_source=lingualens"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-3 py-2 min-h-[40px] rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
          >
            1v1 Coaching <ExternalLink size={11} />
          </a>
        </div>
      </div>
    </div>
  );
};
