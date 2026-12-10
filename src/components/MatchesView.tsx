import {
  AlertCircle,
  GitCompareArrows,
  Search,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { api, MatchesPayload } from '../api/client';
import { CandidateMatch, PublicItemReport } from '../shared/types';
import { ClaimModal } from './ClaimModal';
import { ItemImage } from './ItemImage';
import { formatShortDate, getStatusDisplay, getTypeLabel } from './StatusText';

interface MatchesViewProps {
  data: MatchesPayload | null;
  loading: boolean;
  error: string | null;
  selectedReportId: string | null;
  onClearSelectedReport: () => void;
  onRefresh: () => Promise<void>;
}

const FACTOR_LABELS: Array<{
  key: keyof CandidateMatch['scoreBreakdown'];
  label: string;
}> = [
  { key: 'visualCharacteristics', label: 'Visual Characteristics' },
  { key: 'semanticDescription', label: 'Description Semantics' },
  { key: 'categoryAlignment', label: 'Category Fit' },
  { key: 'locationProximity', label: 'Location Proximity' },
  { key: 'temporalProximity', label: 'Date & Time Proximity' },
];

export function MatchesView({
  data,
  loading,
  error,
  selectedReportId,
  onClearSelectedReport,
  onRefresh,
}: MatchesViewProps) {
  const [subTab, setSubTab] = useState<'matches' | 'directory'>(
    selectedReportId ? 'directory' : 'matches'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'lost' | 'found'>('all');
  const [activeClaimMatch, setActiveClaimMatch] = useState<CandidateMatch | null>(null);
  const [investigatingId, setInvestigatingId] = useState<string | null>(null);
  const [investigateNotice, setInvestigateNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const reportsList = useMemo(() => {
    if (!data) return [];
    return Object.values(data.reportsById).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
  }, [data]);

  const filteredMatches = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.matches.filter((m) => {
      const lost = data.reportsById[m.lostReportId];
      const found = data.reportsById[m.foundReportId];
      if (!lost || !found) return false;
      if (!q) return true;
      return (
        lost.itemName.toLowerCase().includes(q) ||
        found.itemName.toLowerCase().includes(q) ||
        lost.location.toLowerCase().includes(q) ||
        found.location.toLowerCase().includes(q) ||
        m.agentSummary.toLowerCase().includes(q)
      );
    });
  }, [data, searchQuery]);

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reportsList.filter((r) => {
      if (typeFilter !== 'all' && r.type !== typeFilter) return false;
      if (!q) return true;
      return (
        r.itemName.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        r.location.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q)
      );
    });
  }, [reportsList, searchQuery, typeFilter]);

  async function handleRunInvestigation(report: PublicItemReport) {
    setInvestigateNotice(null);
    setInvestigatingId(report.id);
    try {
      const res = await api.investigateReport(report.id);
      await onRefresh();
      setInvestigateNotice({
        type: 'success',
        text:
          res.newlyFoundCount > 0
            ? `Matching Agent discovered ${res.newlyFoundCount} candidate match${res.newlyFoundCount > 1 ? 'es' : ''} for "${report.itemName}".`
            : `Scan completed for "${report.itemName}": ${res.matches.length} total candidate match${res.matches.length === 1 ? '' : 'es'} on file.`,
      });
    } catch (err) {
      setInvestigateNotice({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Matching Agent could not complete investigation.',
      });
    } finally {
      setInvestigatingId(null);
    }
  }

  if (loading && !data) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="h-14 rounded-xl bg-white border border-slate-200 animate-pulse" />
        <div className="h-64 rounded-xl bg-white border border-slate-200 animate-pulse" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-xl bg-white border border-rose-200 p-6">
        <h2 className="text-base font-semibold text-rose-800">Unable to load matching workspace</h2>
        <p className="text-sm text-slate-600 mt-1">{error}</p>
        <button
          type="button"
          onClick={() => onRefresh()}
          className="mt-4 px-4 py-2 text-sm font-semibold rounded-lg bg-slate-900 text-white cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            AI Matching Explorer &amp; Reports
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Inspect explainable multi-factor matches or scan open reports. Similarity scores reflect
            visual and contextual alignment only — never a probability of ownership.
          </p>
        </div>

        {/* Segmented Control */}
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/80 rounded-lg self-start">
          <button
            type="button"
            onClick={() => {
              onClearSelectedReport();
              setSubTab('matches');
            }}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'matches'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Candidate Matches ({data.matches.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('directory')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'directory'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Reports Directory ({reportsList.length})
          </button>
        </div>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl p-3.5">
        <div className="relative flex-1">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by item name, category, location, or match details..."
            aria-label="Search reports and matches"
            className="w-full pl-9 pr-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
        </div>

        {subTab === 'directory' && (
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
            {(['all', 'lost', 'found'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTypeFilter(t)}
                className={`px-3 py-1 text-xs font-medium rounded-md capitalize cursor-pointer whitespace-nowrap ${
                  typeFilter === t
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        )}
      </div>

      {investigateNotice && (
        <div
          role="status"
          className={`rounded-xl border p-4 text-sm flex items-start gap-2.5 ${
            investigateNotice.type === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-900'
              : 'border-lime-300 bg-lime-50 text-slate-900'
          }`}
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{investigateNotice.text}</span>
        </div>
      )}

      {subTab === 'matches' ? (
        filteredMatches.length === 0 ? (
          <div className="rounded-xl bg-white border border-slate-200 p-12 text-center space-y-2">
            <GitCompareArrows className="w-8 h-8 text-slate-400 mx-auto" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-900">No candidate matches found</h2>
            <p className="text-sm text-slate-600 max-w-md mx-auto">
              Switch to the Reports Directory to run the Matching Agent on an open report, or submit
              a new Lost or Found report.
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {filteredMatches.map((match) => {
              const lost = data.reportsById[match.lostReportId];
              const found = data.reportsById[match.foundReportId];
              if (!lost || !found) return null;

              const existingClaim = data.publicClaims.find((c) => c.matchId === match.id);

              return (
                <article
                  key={match.id}
                  className="rounded-xl bg-white border border-slate-200 overflow-hidden"
                >
                  {/* Dark Navy Match Header Strip */}
                  <div className="bg-[#0B1220] text-white px-6 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div>
                      <p className="text-xs text-slate-300">
                        {lost.category}
                        <span aria-hidden="true"> · </span>
                        {match.status === 'approved'
                          ? 'Recovered & Approved'
                          : match.status === 'claim_submitted'
                            ? 'Ownership Claim Pending Review'
                            : 'Active Candidate Pair'}
                        {match.isDemo && (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span className="text-lime-400 font-medium">Demo Data</span>
                          </>
                        )}
                      </p>
                      <h2 className="text-base font-semibold text-white mt-0.5">
                        {lost.itemName} ↔ {found.itemName}
                      </h2>
                    </div>

                    <div className="flex items-center gap-4 shrink-0">
                      <div className="text-right">
                        <p className="text-xl font-bold font-mono text-lime-400 tabular-nums">
                          {match.similarityIndex} / 100
                        </p>
                        <p className="text-[11px] text-slate-400">
                          Similarity Index (Not Ownership Probability)
                        </p>
                      </div>

                      {match.status === 'candidate' && (
                        <button
                          type="button"
                          onClick={() => setActiveClaimMatch(match)}
                          className="px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Claim Ownership
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Pair Comparison & Explainability */}
                  <div className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
                    {/* Side-by-side Lost & Found */}
                    <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-5">
                      <div className="space-y-2.5">
                        <p className="text-xs font-semibold text-rose-700">
                          Lost Report · {formatShortDate(lost.eventDate)}
                        </p>
                        <ItemImage
                          src={lost.imageUrl}
                          alt={lost.itemName}
                          aspectClass="aspect-[4/3]"
                          className="rounded-lg border border-slate-200"
                        />
                        <h3 className="text-sm font-semibold text-slate-900">{lost.itemName}</h3>
                        <p className="text-xs text-slate-600 leading-relaxed">{lost.description}</p>
                        <p className="text-xs text-slate-500">
                          {lost.location} ({lost.locationZone})
                        </p>
                      </div>

                      <div className="space-y-2.5">
                        <p className="text-xs font-semibold text-emerald-700">
                          Found Report · {formatShortDate(found.eventDate)}
                        </p>
                        <ItemImage
                          src={found.imageUrl}
                          alt={found.itemName}
                          aspectClass="aspect-[4/3]"
                          className="rounded-lg border border-slate-200"
                        />
                        <h3 className="text-sm font-semibold text-slate-900">{found.itemName}</h3>
                        <p className="text-xs text-slate-600 leading-relaxed">{found.description}</p>
                        <p className="text-xs text-slate-500">
                          {found.location} ({found.locationZone})
                        </p>
                      </div>
                    </div>

                    {/* Explainable Breakdown & Reasons */}
                    <div className="lg:col-span-5 space-y-4 lg:border-l lg:border-slate-100 lg:pl-6">
                      <div>
                        <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wider">
                          Matching Agent Brief
                        </h3>
                        <p className="text-xs text-slate-700 mt-1 leading-relaxed">
                          {match.agentSummary}
                        </p>
                      </div>

                      <div className="space-y-2">
                        {FACTOR_LABELS.map(({ key, label }) => {
                          const val = match.scoreBreakdown[key];
                          return (
                            <div key={key} className="space-y-1">
                              <div className="flex justify-between text-xs">
                                <span className="text-slate-600">{label}</span>
                                <span className="font-mono font-medium text-slate-900 tabular-nums">
                                  {val}
                                </span>
                              </div>
                              <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                                <div
                                  className="h-full bg-lime-500 rounded-full"
                                  style={{ width: `${val}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {match.reasons.length > 0 && (
                        <div>
                          <h4 className="text-xs font-semibold text-slate-900 mb-1">
                            Matching Signals
                          </h4>
                          <ul className="list-disc pl-4 space-y-1 text-xs text-slate-700">
                            {match.reasons.map((r, idx) => (
                              <li key={idx}>{r}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {match.uncertainties.length > 0 && (
                        <div>
                          <h4 className="text-xs font-semibold text-amber-800 mb-1">
                            Uncertainties &amp; Gaps
                          </h4>
                          <ul className="list-disc pl-4 space-y-1 text-xs text-amber-800">
                            {match.uncertainties.map((u, idx) => (
                              <li key={idx}>{u}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {existingClaim && (
                        <div className="pt-2 border-t border-slate-100 flex items-center gap-2 text-xs text-slate-700">
                          <ShieldCheck className="w-4 h-4 text-lime-700 shrink-0" aria-hidden="true" />
                          <span>
                            Claim status:{' '}
                            <strong className="text-slate-900">
                              {existingClaim.status === 'pending_review'
                                ? 'Pending Human Review'
                                : existingClaim.status === 'approved'
                                  ? 'Approved by Coordinator'
                                  : 'Rejected'}
                            </strong>
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : (
        /* Reports Directory */
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredReports.map((report) => {
            const typeMeta = getTypeLabel(report.type);
            const statusMeta = getStatusDisplay(report.status);
            const isHighlighted = selectedReportId === report.id;

            return (
              <article
                key={report.id}
                className={`rounded-xl bg-white border overflow-hidden flex flex-col ${
                  isHighlighted ? 'border-lime-500 ring-2 ring-lime-300' : 'border-slate-200'
                }`}
              >
                <ItemImage src={report.imageUrl} alt={report.itemName} aspectClass="aspect-[4/3]" />
                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div className="space-y-2">
                    <div className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
                      <span className={typeMeta.colorClass}>{typeMeta.label}</span>
                      <span aria-hidden="true">·</span>
                      <span>{report.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatShortDate(report.eventDate)}</span>
                      {report.isDemo && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-slate-600">Demo Data</span>
                        </>
                      )}
                    </div>

                    <h3 className="text-sm font-semibold text-slate-900">{report.itemName}</h3>
                    <p className="text-xs text-slate-600 leading-relaxed">{report.description}</p>
                    <p className="text-xs text-slate-500">
                      {report.location} ({report.locationZone})
                    </p>

                    {report.visionAnalysis && (
                      <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-600 space-y-1">
                        <p>
                          <strong className="text-slate-800">Vision Traits:</strong>{' '}
                          {report.visionAnalysis.primaryColor}
                          {report.visionAnalysis.brand
                            ? ` · Brand: ${report.visionAnalysis.brand}`
                            : ' · Brand unidentifiable'}
                        </p>
                        {report.visionAnalysis.distinctiveFeatures.length > 0 && (
                          <p className="line-clamp-2">
                            {report.visionAnalysis.distinctiveFeatures.slice(0, 2).join('; ')}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                    <span className={`text-xs ${statusMeta.colorClass}`}>{statusMeta.label}</span>
                    {report.status !== 'recovered' && (
                      <button
                        type="button"
                        onClick={() => handleRunInvestigation(report)}
                        disabled={investigatingId === report.id}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-slate-900 hover:text-lime-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-lime-600" aria-hidden="true" />
                        {investigatingId === report.id ? 'Scanning...' : 'Run Matching Agent'}
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {activeClaimMatch &&
        data.reportsById[activeClaimMatch.lostReportId] &&
        data.reportsById[activeClaimMatch.foundReportId] && (
          <ClaimModal
            match={activeClaimMatch}
            lostReport={data.reportsById[activeClaimMatch.lostReportId]}
            foundReport={data.reportsById[activeClaimMatch.foundReportId]}
            onClose={() => setActiveClaimMatch(null)}
            onSubmitted={() => {
              onRefresh();
            }}
          />
        )}
    </div>
  );
}
