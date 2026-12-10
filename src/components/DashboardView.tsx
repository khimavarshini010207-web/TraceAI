import {
  ArrowRight,
  Bell,
  CheckCircle2,
  Eye,
  GitCompareArrows,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { DashboardPayload } from '../api/client';
import { PublicItemReport } from '../shared/types';
import { ItemImage } from './ItemImage';
import { formatShortDate, formatTimestamp, getStatusDisplay, getTypeLabel } from './StatusText';

export type WorkspaceTab =
  | 'dashboard'
  | 'report-lost'
  | 'report-found'
  | 'matches'
  | 'notifications'
  | 'admin';

interface DashboardViewProps {
  data: DashboardPayload | null;
  loading: boolean;
  error: string | null;
  resettingDemo: boolean;
  demoResetEnabled: boolean;
  demoResetNotice: string | null;
  onNavigate: (tab: WorkspaceTab) => void;
  onSelectReport: (report: PublicItemReport) => void;
  onResetDemo: () => void;
  onRetry: () => void;
}

export function DashboardView({
  data,
  loading,
  error,
  resettingDemo,
  demoResetEnabled,
  demoResetNotice,
  onNavigate,
  onSelectReport,
  onResetDemo,
  onRetry,
}: DashboardViewProps) {
  if (loading && !data) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading dashboard">
        <div className="h-44 rounded-xl bg-slate-900/90 animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-28 rounded-xl bg-white border border-slate-200 animate-pulse" />
          ))}
        </div>
        <div className="h-64 rounded-xl bg-white border border-slate-200 animate-pulse" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-xl bg-white border border-rose-200 p-6 text-slate-900">
        <h2 className="text-lg font-semibold text-rose-800">Unable to load dashboard overview</h2>
        <p className="text-sm text-slate-600 mt-1">{error}</p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!data) return null;
  const { stats, recentReports, topMatches, recentActivity, reportsById } = data;

  return (
    <div className="space-y-8">
      {/* Hero Investigation Anchor */}
      <section className="rounded-xl bg-[#0B1220] text-slate-100 p-6 lg:p-8 border border-slate-800">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div className="max-w-2xl space-y-2.5">
            <p className="text-xs font-medium tracking-wide text-lime-400">
              TRACE AI Investigation Workspace
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white text-balance">
              Don&apos;t just report a lost item. Let AI find it.
            </h1>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
              Submit photographs and contextual clues. Specialized Vision, Matching, and
              Verification agents surface explainable candidate pairs while human coordinators retain
              final ownership approval.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('report-lost')}
              className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lime-400"
            >
              Report Lost Item
            </button>
            <button
              type="button"
              onClick={() => onNavigate('report-found')}
              className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-slate-800 text-white border border-slate-700 hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lime-400"
            >
              Report Found Item
            </button>
          </div>
        </div>

        {/* Demo data disclosure strip */}
        <div className="mt-6 pt-5 border-t border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs text-slate-400">
          <div className="space-y-1">
            <span>
              Includes realistic sample demo records ({stats.demoRecordsCount} demo items) labeled{' '}
              <strong className="text-slate-200 font-medium">Demo Data</strong> so you can test
              matching and claims right away.
            </span>
            {demoResetNotice && (
              <p className="text-amber-300">{demoResetNotice}</p>
            )}
          </div>
          {demoResetEnabled && (
            <button
              type="button"
              onClick={onResetDemo}
              disabled={resettingDemo}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-lime-400 hover:text-lime-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              {resettingDemo ? 'Resetting demo records...' : 'Reset Demo Data'}
            </button>
          )}
        </div>
      </section>

      {/* 4-Column KPI Strip */}
      <section aria-label="Investigation metrics" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-white border border-slate-200 p-5">
          <p className="text-xs font-medium text-slate-500">Total Reports</p>
          <p className="text-3xl font-bold text-slate-900 mt-1 tabular-nums">
            {stats.totalReports}
          </p>
          <p className="text-xs text-slate-500 mt-2 tabular-nums">
            {stats.recoveredCount} recovered and closed
          </p>
        </div>

        <div className="rounded-xl bg-white border border-slate-200 p-5">
          <p className="text-xs font-medium text-slate-500">Lost Items</p>
          <p className="text-3xl font-bold text-slate-900 mt-1 tabular-nums">{stats.lostCount}</p>
          <p className="text-xs text-slate-500 mt-2">Active owner searches</p>
        </div>

        <div className="rounded-xl bg-white border border-slate-200 p-5">
          <p className="text-xs font-medium text-slate-500">Found Items</p>
          <p className="text-3xl font-bold text-slate-900 mt-1 tabular-nums">{stats.foundCount}</p>
          <p className="text-xs text-slate-500 mt-2">Logged at intake desks</p>
        </div>

        <div className="rounded-xl bg-white border border-slate-200 p-5">
          <p className="text-xs font-medium text-slate-500">Potential AI Matches</p>
          <p className="text-3xl font-bold text-slate-900 mt-1 tabular-nums">
            {stats.potentialMatchesCount}
          </p>
          <p className="text-xs text-slate-500 mt-2 tabular-nums">
            {stats.pendingClaimsCount} claim{stats.pendingClaimsCount === 1 ? '' : 's'} awaiting human review
          </p>
        </div>
      </section>

      {/* Three Specialized AI Agents Overview */}
      <section aria-label="Three specialized AI agents" className="rounded-xl bg-white border border-slate-200 p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Investigation Overview: Three Specialized AI Agents
            </h2>
            <p className="text-sm text-slate-600 mt-0.5">
              Transparent, human-in-the-loop recovery pipeline. AI never releases property
              independently.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('matches')}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900 hover:text-lime-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Explore Matches
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-4 border-t border-slate-100">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Eye className="w-4 h-4 text-lime-600 shrink-0" aria-hidden="true" />
              <span>01. Vision Agent</span>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Extracts category, color, visible marks, and legible brand signals from uploaded
              photos while flagging visual uncertainties.
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <GitCompareArrows className="w-4 h-4 text-lime-600 shrink-0" aria-hidden="true" />
              <span>02. Matching Agent</span>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Scores visual, semantic, category, location, and date proximity into an explainable
              Similarity Index — never an ownership probability.
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <ShieldCheck className="w-4 h-4 text-lime-600 shrink-0" aria-hidden="true" />
              <span>03. Verification Agent</span>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Evaluates private ownership evidence against intake clues and produces an advisory
              checklist for human coordinator approval.
            </p>
          </div>
        </div>
      </section>

      {/* Main Split: Top Candidate Matches & Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Candidate Matches */}
        <section className="lg:col-span-7 rounded-xl bg-white border border-slate-200 p-6">
          <div className="flex items-center justify-between gap-4 mb-4">
            <h2 className="text-base font-semibold text-slate-900">Active Candidate Matches</h2>
            <button
              type="button"
              onClick={() => onNavigate('matches')}
              className="text-xs font-semibold text-slate-700 hover:text-slate-950 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              View All
            </button>
          </div>

          {topMatches.length === 0 ? (
            <div className="py-10 text-center border-t border-slate-100">
              <p className="text-sm text-slate-600">No candidate matches recorded yet.</p>
              <button
                type="button"
                onClick={() => onNavigate('report-lost')}
                className="mt-3 px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Log First Report
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {topMatches.map((match) => {
                const lost = reportsById[match.lostReportId];
                const found = reportsById[match.foundReportId];
                if (!lost || !found) return null;

                return (
                  <div key={match.id} className="py-4 first:pt-0 last:pb-0 space-y-2.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-slate-900 truncate">
                          {lost.itemName} ↔ {found.itemName}
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {lost.locationZone}
                          <span aria-hidden="true"> · </span>
                          {match.status === 'approved'
                            ? 'Approved & Recovered'
                            : match.status === 'claim_submitted'
                              ? 'Claim Pending Review'
                              : 'Candidate Match'}
                          {match.isDemo && (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span className="text-slate-600 font-medium">Demo Data</span>
                            </>
                          )}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="text-lg font-bold font-mono text-slate-900 tabular-nums">
                          {match.similarityIndex}
                        </span>
                        <span className="text-xs text-slate-500 ml-1">/ 100 Index</span>
                      </div>
                    </div>

                    <p className="text-xs text-slate-600 leading-relaxed">{match.agentSummary}</p>

                    <div className="flex items-center justify-between gap-3 pt-1">
                      <span className="text-[11px] text-slate-500">
                        Visual {match.scoreBreakdown.visualCharacteristics} · Semantic{' '}
                        {match.scoreBreakdown.semanticDescription} · Location{' '}
                        {match.scoreBreakdown.locationProximity}
                      </span>
                      <button
                        type="button"
                        onClick={() => onNavigate('matches')}
                        className="text-xs font-semibold text-lime-700 hover:text-lime-800 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Inspect Pair
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Recent Activity Feed */}
        <section className="lg:col-span-5 rounded-xl bg-white border border-slate-200 p-6">
          <div className="flex items-center justify-between gap-4 mb-4">
            <h2 className="text-base font-semibold text-slate-900">Recent Activity</h2>
            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-slate-950 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5" aria-hidden="true" />
              All Alerts
            </button>
          </div>

          {recentActivity.length === 0 ? (
            <p className="text-sm text-slate-500 py-6 border-t border-slate-100">
              No recent investigation activity.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {recentActivity.map((item) => (
                <div key={item.id} className="py-3.5 first:pt-0 last:pb-0 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-medium text-slate-900">{item.title}</p>
                    {item.type === 'claim_approved' && (
                      <CheckCircle2
                        className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{item.message}</p>
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    {item.investigationStatus}
                    <span aria-hidden="true"> · </span>
                    {formatTimestamp(item.createdAt)}
                    {item.isDemo && (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span>Demo Data</span>
                      </>
                    )}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Latest Reports Gallery */}
      <section className="rounded-xl bg-white border border-slate-200 p-6">
        <div className="flex items-center justify-between gap-4 mb-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Recent Lost &amp; Found Reports</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Public intake index. Contact details and private verification clues remain hidden.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('matches')}
            className="text-xs font-semibold text-slate-700 hover:text-slate-950 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Browse Directory
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {recentReports.map((report) => {
            const typeMeta = getTypeLabel(report.type);
            const statusMeta = getStatusDisplay(report.status);
            return (
              <article
                key={report.id}
                className="rounded-xl border border-slate-200 overflow-hidden bg-white flex flex-col"
              >
                <ItemImage src={report.imageUrl} alt={report.itemName} aspectClass="aspect-[4/3]" />
                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
                      <span className={typeMeta.colorClass}>{typeMeta.label}</span>
                      <span aria-hidden="true">·</span>
                      <span>{report.category}</span>
                      {report.isDemo && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-slate-600">Demo Data</span>
                        </>
                      )}
                    </div>
                    <h3 className="text-sm font-semibold text-slate-900 leading-snug">
                      {report.itemName}
                    </h3>
                    <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                      {report.description}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                    <span className={statusMeta.colorClass}>{statusMeta.label}</span>
                    <button
                      type="button"
                      onClick={() => onSelectReport(report)}
                      className="font-semibold text-slate-900 hover:text-lime-700 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Inspect
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
