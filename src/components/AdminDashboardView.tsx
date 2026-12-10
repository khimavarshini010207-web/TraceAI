import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Lock,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { FormEvent, useMemo, useState } from 'react';
import { AdminOverviewPayload, api } from '../api/client';
import { AdminAuthStatus } from '../shared/types';
import { ItemImage } from './ItemImage';
import {
  formatShortDate,
  formatTimestamp,
  getAlignmentDisplay,
  getStatusDisplay,
  getTypeLabel,
} from './StatusText';

interface AdminDashboardViewProps {
  data: AdminOverviewPayload | null;
  authStatus: AdminAuthStatus | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => Promise<void>;
  onAuthChanged: () => Promise<void>;
}

export function AdminDashboardView({
  data,
  authStatus,
  loading,
  error,
  onRefresh,
  onAuthChanged,
}: AdminDashboardViewProps) {
  const [adminTab, setAdminTab] = useState<'claims' | 'matches' | 'reports' | 'recovered'>('claims');
  const [notesByClaim, setNotesByClaim] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Coordinator Auth state
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const recoveredReports = useMemo(() => {
    if (!data) return [];
    return data.reports.filter((r) => r.status === 'recovered');
  }, [data]);

  async function handleSetupSubmit(e: FormEvent) {
    e.preventDefault();
    setAuthError(null);
    if (passcode.trim().length < 8) {
      setAuthError('Coordinator passcode must be at least 8 characters.');
      return;
    }
    if (passcode !== confirmPasscode) {
      setAuthError('Passcodes do not match.');
      return;
    }
    setAuthSubmitting(true);
    try {
      await api.setupAdminPasscode(passcode);
      setPasscode('');
      setConfirmPasscode('');
      await onAuthChanged();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to complete coordinator setup.');
    } finally {
      setAuthSubmitting(false);
    }
  }

  async function handleLoginSubmit(e: FormEvent) {
    e.preventDefault();
    setAuthError(null);
    if (!passcode.trim()) {
      setAuthError('Please enter the coordinator passcode.');
      return;
    }
    setAuthSubmitting(true);
    try {
      await api.loginAdmin(passcode);
      setPasscode('');
      await onAuthChanged();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setAuthSubmitting(false);
    }
  }

  async function handleLogout() {
    setAuthSubmitting(true);
    try {
      await api.logoutAdmin();
      await onAuthChanged();
    } finally {
      setAuthSubmitting(false);
    }
  }

  async function handleClaimDecision(claimId: string, decision: 'approved' | 'rejected') {
    setActionMessage(null);
    setBusyId(claimId);
    try {
      await api.decideClaim(claimId, decision, notesByClaim[claimId]);
      await onRefresh();
      setActionMessage({
        type: 'success',
        text:
          decision === 'approved'
            ? 'Claim approved by human coordinator. Linked reports marked as Recovered.'
            : 'Claim rejected by human coordinator. Item returned to candidate pool.',
      });
    } catch (err) {
      setActionMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to record decision.',
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleRerunVerification(claimId: string) {
    setActionMessage(null);
    setBusyId(claimId);
    try {
      await api.rerunClaimVerification(claimId);
      await onRefresh();
      setActionMessage({
        type: 'success',
        text: 'Verification Agent generated an updated advisory memo.',
      });
    } catch (err) {
      setActionMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Verification Agent request failed.',
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDismissMatch(matchId: string) {
    setActionMessage(null);
    setBusyId(matchId);
    try {
      await api.dismissMatch(matchId);
      await onRefresh();
      setActionMessage({
        type: 'success',
        text: 'Candidate match dismissed from active queue.',
      });
    } catch (err) {
      setActionMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to dismiss match.',
      });
    } finally {
      setBusyId(null);
    }
  }

  if (loading && !data && !authStatus) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="h-24 rounded-xl bg-slate-900/90 animate-pulse" />
        <div className="h-72 rounded-xl bg-white border border-slate-200 animate-pulse" />
      </div>
    );
  }

  // Server-enforced Coordinator Authentication Gate
  if (!authStatus?.authenticated) {
    return (
      <div className="max-w-lg mx-auto py-8">
        <div className="rounded-xl bg-white border border-slate-200 overflow-hidden">
          <div className="bg-[#0B1220] text-white p-6 space-y-2">
            <div className="flex items-center gap-2 text-xs font-medium text-lime-400">
              <Lock className="w-4 h-4" aria-hidden="true" />
              <span>Protected Coordinator Review Desk</span>
            </div>
            <h1 className="text-xl font-bold tracking-tight">
              {authStatus?.mode === 'setup_required'
                ? 'Set Up Preview Coordinator Passcode'
                : 'Coordinator Sign-In Required'}
            </h1>
            <p className="text-xs text-slate-300 leading-relaxed">
              Private contact details, ownership evidence, and claim approval actions are
              restricted to server-authenticated coordinators.
            </p>
          </div>

          <div className="p-6 space-y-4">
            {authStatus?.mode === 'disabled_in_production' ? (
              <div
                role="alert"
                className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900 space-y-1.5"
              >
                <p className="font-semibold">Admin authentication is not configured</p>
                <p className="text-xs text-rose-800 leading-relaxed">
                  Set the <span className="font-mono">ADMIN_PASSCODE</span> server environment
                  secret before accessing the Coordinator Review Desk in production.
                </p>
              </div>
            ) : authStatus?.mode === 'setup_required' ? (
              <form onSubmit={handleSetupSubmit} className="space-y-4" noValidate>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700 leading-relaxed">
                  Preview mode detected with no <span className="font-mono">ADMIN_PASSCODE</span>{' '}
                  configured yet. Claim a one-time coordinator passcode below (stored hashed on the
                  server). Disabled automatically in production.
                </div>

                {authError && (
                  <div
                    role="alert"
                    className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{authError}</span>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="setup-passcode"
                    className="block text-xs font-medium text-slate-900"
                  >
                    Create Coordinator Passcode (min 8 characters)
                  </label>
                  <input
                    id="setup-passcode"
                    type="password"
                    required
                    minLength={8}
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    autoComplete="new-password"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-400/50"
                  />
                </div>

                <div>
                  <label
                    htmlFor="confirm-passcode"
                    className="block text-xs font-medium text-slate-900"
                  >
                    Confirm Passcode
                  </label>
                  <input
                    id="confirm-passcode"
                    type="password"
                    required
                    minLength={8}
                    value={confirmPasscode}
                    onChange={(e) => setConfirmPasscode(e.target.value)}
                    autoComplete="new-password"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-400/50"
                  />
                </div>

                <button
                  type="submit"
                  disabled={authSubmitting}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <KeyRound className="w-4 h-4" aria-hidden="true" />
                  {authSubmitting ? 'Saving Passcode...' : 'Claim Coordinator Access'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleLoginSubmit} className="space-y-4" noValidate>
                {authError && (
                  <div
                    role="alert"
                    className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{authError}</span>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="login-passcode"
                    className="block text-xs font-medium text-slate-900"
                  >
                    Coordinator Passcode
                  </label>
                  <input
                    id="login-passcode"
                    type="password"
                    required
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    autoComplete="current-password"
                    placeholder="Enter coordinator passcode"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-400/50"
                  />
                </div>

                <button
                  type="submit"
                  disabled={authSubmitting}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <KeyRound className="w-4 h-4" aria-hidden="true" />
                  {authSubmitting ? 'Verifying Session...' : 'Sign In to Review Desk'}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (loading && !data) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="h-24 rounded-xl bg-slate-900/90 animate-pulse" />
        <div className="h-72 rounded-xl bg-white border border-slate-200 animate-pulse" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-xl bg-white border border-rose-200 p-6">
        <h2 className="text-base font-semibold text-rose-800">Unable to load Admin Review Desk</h2>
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
  const { stats, claims, matches, reports, reportsById } = data;

  return (
    <div className="space-y-6">
      {/* Admin Header Banner */}
      <section className="rounded-xl bg-[#0B1220] text-white p-6 border border-slate-800 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-medium text-lime-400">
            <Lock className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Authenticated Coordinator Human-Review Desk</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight">Admin Verification &amp; Operations</h1>
          <p className="text-sm text-slate-300">
            Private claimant evidence and contact records are restricted to this review desk. AI
            provides advisory checks only; coordinators authorize every property release.
          </p>
        </div>

        <div className="flex flex-col items-start md:items-end gap-4 shrink-0">
          <button
            type="button"
            onClick={handleLogout}
            disabled={authSubmitting}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700 transition-colors cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            Sign Out
          </button>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-left">
            <div>
              <p className="text-xs text-slate-400">Pending Claims</p>
              <p className="text-xl font-bold font-mono text-lime-400 tabular-nums">
                {stats.pendingClaimsCount}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Active Matches</p>
              <p className="text-xl font-bold font-mono text-white tabular-nums">
                {stats.potentialMatchesCount}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Total Reports</p>
              <p className="text-xl font-bold font-mono text-white tabular-nums">
                {stats.totalReports}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Recovered</p>
              <p className="text-xl font-bold font-mono text-emerald-400 tabular-nums">
                {stats.recoveredCount}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Segmented Navigation */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/80 rounded-lg">
        {(
          [
            { id: 'claims', label: `Ownership Claims (${claims.length})` },
            { id: 'matches', label: `Candidate Matches (${matches.length})` },
            { id: 'reports', label: `All Reports (${reports.length})` },
            { id: 'recovered', label: `Recovered Tracker (${recoveredReports.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setAdminTab(tab.id)}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              adminTab === tab.id
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {actionMessage && (
        <div
          role="status"
          className={`rounded-xl border p-4 text-sm flex items-start gap-2.5 ${
            actionMessage.type === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-900'
              : 'border-lime-300 bg-lime-50 text-slate-900'
          }`}
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{actionMessage.text}</span>
        </div>
      )}

      {/* TAB 1: OWNERSHIP CLAIMS HUMAN REVIEW */}
      {adminTab === 'claims' && (
        <div className="space-y-6">
          {claims.length === 0 ? (
            <div className="rounded-xl bg-white border border-slate-200 p-10 text-center text-sm text-slate-500">
              No ownership claims submitted yet.
            </div>
          ) : (
            claims.map((claim) => {
              const lost = reportsById[claim.lostReportId];
              const found = reportsById[claim.foundReportId];
              const memo = claim.aiVerificationMemo;
              const alignmentMeta = memo ? getAlignmentDisplay(memo.alignmentLevel) : null;

              return (
                <article
                  key={claim.id}
                  className="rounded-xl bg-white border border-slate-200 overflow-hidden"
                >
                  <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs text-slate-500 font-mono">
                        Claim {claim.id}
                        <span aria-hidden="true"> · </span>
                        Submitted {formatTimestamp(claim.createdAt)}
                        {claim.isDemo && (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span className="font-sans font-medium text-slate-700">Demo Data</span>
                          </>
                        )}
                      </p>
                      <h2 className="text-base font-semibold text-slate-900 mt-0.5">
                        {found?.itemName || 'Found Item'} — Claimant: {claim.claimantName}
                      </h2>
                    </div>

                    <div className="text-xs font-semibold">
                      {claim.status === 'pending_review' && (
                        <span className="text-amber-700">Pending Human Review</span>
                      )}
                      {claim.status === 'approved' && (
                        <span className="text-emerald-700 inline-flex items-center gap-1">
                          <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                          Approved &amp; Recovered
                        </span>
                      )}
                      {claim.status === 'rejected' && (
                        <span className="text-rose-700 inline-flex items-center gap-1">
                          <XCircle className="w-4 h-4" aria-hidden="true" />
                          Rejected
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
                    {/* Private Evidence & Contact Comparison */}
                    <div className="lg:col-span-6 space-y-4">
                      <div className="grid grid-cols-2 gap-4">
                        {lost && (
                          <div className="space-y-1.5">
                            <p className="text-xs font-semibold text-rose-700">Lost Report</p>
                            <ItemImage
                              src={lost.imageUrl}
                              alt={lost.itemName}
                              aspectClass="aspect-[4/3]"
                              className="rounded-lg border border-slate-200"
                            />
                            <p className="text-xs font-medium text-slate-900">{lost.itemName}</p>
                            <p className="text-[11px] text-slate-500">
                              Owner contact: {lost.privateContact.name} ({lost.privateContact.email})
                            </p>
                          </div>
                        )}
                        {found && (
                          <div className="space-y-1.5">
                            <p className="text-xs font-semibold text-emerald-700">Found Intake</p>
                            <ItemImage
                              src={found.imageUrl}
                              alt={found.itemName}
                              aspectClass="aspect-[4/3]"
                              className="rounded-lg border border-slate-200"
                            />
                            <p className="text-xs font-medium text-slate-900">{found.itemName}</p>
                            <p className="text-[11px] text-slate-500">
                              Finder / Desk: {found.privateContact.name} ({found.privateContact.email})
                            </p>
                          </div>
                        )}
                      </div>

                      <div className="pt-3 border-t border-slate-100 space-y-2 text-xs">
                        <p className="font-semibold text-slate-900">
                          Claimant Private Evidence (Hidden from Public)
                        </p>
                        <p className="text-slate-700 leading-relaxed bg-slate-50 p-3 rounded-lg border border-slate-200">
                          {claim.privateEvidence}
                        </p>
                        {claim.serialOrUniqueId && (
                          <p className="text-slate-600">
                            Unique ID / Serial:{' '}
                            <span className="font-mono text-slate-900">
                              {claim.serialOrUniqueId}
                            </span>
                          </p>
                        )}
                        <p className="text-slate-600">
                          Claimant Contact: <strong className="text-slate-900">{claim.claimantEmail}</strong>
                          {claim.claimantPhone ? ` · ${claim.claimantPhone}` : ''}
                        </p>
                        {found?.privateVerificationNotes && (
                          <div className="pt-2">
                            <p className="font-semibold text-slate-900 mb-1">
                              Finder / Intake Private Verification Notes
                            </p>
                            <p className="text-slate-700 bg-slate-50 p-3 rounded-lg border border-slate-200">
                              {found.privateVerificationNotes}
                            </p>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Verification Agent Advisory & Human Decision */}
                    <div className="lg:col-span-6 space-y-4 lg:border-l lg:border-slate-100 lg:pl-6">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <ShieldCheck className="w-4 h-4 text-lime-700" aria-hidden="true" />
                          <h3 className="text-sm font-semibold text-slate-900">
                            Verification Agent Advisory Memo
                          </h3>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRerunVerification(claim.id)}
                          disabled={busyId === claim.id}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-lime-700 cursor-pointer disabled:opacity-50"
                        >
                          <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                          Re-run AI Check
                        </button>
                      </div>

                      {memo ? (
                        <div className="space-y-3 text-xs">
                          <p className={alignmentMeta?.colorClass}>{alignmentMeta?.label}</p>

                          {memo.observedMatches.length > 0 && (
                            <div>
                              <p className="font-semibold text-slate-900 mb-1">
                                Aligned Private Clues
                              </p>
                              <ul className="list-disc pl-4 space-y-1 text-slate-700">
                                {memo.observedMatches.map((m, i) => (
                                  <li key={i}>{m}</li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {memo.discrepanciesOrGaps.length > 0 && (
                            <div>
                              <p className="font-semibold text-amber-800 mb-1">
                                Gaps or Unverified Points
                              </p>
                              <ul className="list-disc pl-4 space-y-1 text-amber-800">
                                {memo.discrepanciesOrGaps.map((d, i) => (
                                  <li key={i}>{d}</li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {memo.recommendedHumanChecks.length > 0 && (
                            <div>
                              <p className="font-semibold text-slate-900 mb-1">
                                Recommended In-Person Coordinator Checks
                              </p>
                              <ul className="list-disc pl-4 space-y-1 text-slate-700">
                                {memo.recommendedHumanChecks.map((c, i) => (
                                  <li key={i}>{c}</li>
                                ))}
                              </ul>
                            </div>
                          )}

                          <p className="text-[11px] text-slate-500 italic">{memo.advisoryNote}</p>
                        </div>
                      ) : (
                        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2">
                          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                          <div>
                            <p className="font-semibold">AI Verification Memo Unavailable</p>
                            <p className="mt-0.5">
                              {claim.aiError ||
                                'Run the Verification Agent above or proceed directly with manual inspection.'}
                            </p>
                          </div>
                        </div>
                      )}

                      {claim.status === 'pending_review' ? (
                        <div className="pt-4 border-t border-slate-200 space-y-3">
                          <div>
                            <label
                              htmlFor={`notes-${claim.id}`}
                              className="block text-xs font-medium text-slate-900"
                            >
                              Human Coordinator Review Notes
                            </label>
                            <textarea
                              id={`notes-${claim.id}`}
                              rows={2}
                              value={notesByClaim[claim.id] || ''}
                              onChange={(e) =>
                                setNotesByClaim((prev) => ({
                                  ...prev,
                                  [claim.id]: e.target.value,
                                }))
                              }
                              placeholder="Record physical inspection results, ID verification, or rejection rationale..."
                              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-400/50"
                            />
                          </div>

                          <div className="flex flex-wrap items-center gap-3">
                            <button
                              type="button"
                              onClick={() => handleClaimDecision(claim.id, 'approved')}
                              disabled={busyId === claim.id}
                              className="px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 transition-colors cursor-pointer disabled:opacity-50"
                            >
                              Approve &amp; Mark Recovered
                            </button>
                            <button
                              type="button"
                              onClick={() => handleClaimDecision(claim.id, 'rejected')}
                              disabled={busyId === claim.id}
                              className="px-4 py-2 text-xs font-semibold rounded-lg border border-rose-300 text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer disabled:opacity-50"
                            >
                              Reject Claim
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="pt-4 border-t border-slate-200 text-xs text-slate-600 space-y-1">
                          <p>
                            Reviewed: <span className="tabular-nums">{formatTimestamp(claim.reviewedAt || claim.updatedAt)}</span>
                          </p>
                          {claim.reviewerNotes && (
                            <p className="text-slate-800">
                              <strong>Coordinator Notes:</strong> {claim.reviewerNotes}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: CANDIDATE MATCHES REVIEW */}
      {adminTab === 'matches' && (
        <div className="rounded-xl bg-white border border-slate-200 overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Pair</th>
                <th className="py-3 px-4 text-right">Similarity Index</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Agent Brief</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {matches.map((m) => {
                const lost = reportsById[m.lostReportId];
                const found = reportsById[m.foundReportId];
                return (
                  <tr key={m.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-medium text-slate-900">
                      {lost?.itemName || m.lostReportId} ↔ {found?.itemName || m.foundReportId}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">
                      {m.similarityIndex} / 100
                    </td>
                    <td className="py-3 px-4 text-slate-700 capitalize">
                      {m.status.replace('_', ' ')}
                    </td>
                    <td className="py-3 px-4 text-slate-600 max-w-md">{m.agentSummary}</td>
                    <td className="py-3 px-4 text-right">
                      {m.status === 'candidate' && (
                        <button
                          type="button"
                          onClick={() => handleDismissMatch(m.id)}
                          disabled={busyId === m.id}
                          className="text-xs font-semibold text-rose-700 hover:text-rose-800 cursor-pointer disabled:opacity-50"
                        >
                          Dismiss
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 3 & 4: ALL REPORTS & RECOVERED TRACKER */}
      {(adminTab === 'reports' || adminTab === 'recovered') && (
        <div className="rounded-xl bg-white border border-slate-200 overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Type</th>
                <th className="py-3 px-4">Item</th>
                <th className="py-3 px-4">Location &amp; Date</th>
                <th className="py-3 px-4">Private Contact (Admin Only)</th>
                <th className="py-3 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {(adminTab === 'recovered' ? recoveredReports : reports).map((r) => {
                const typeMeta = getTypeLabel(r.type);
                const statusMeta = getStatusDisplay(r.status);
                return (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className={`py-3 px-4 whitespace-nowrap ${typeMeta.colorClass}`}>
                      {typeMeta.label}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-semibold text-slate-900">{r.itemName}</p>
                      <p className="text-slate-500">
                        {r.category}
                        {r.isDemo ? ' · Demo Data' : ''}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-slate-600">
                      <p>{r.location}</p>
                      <p className="text-slate-500 tabular-nums">{formatShortDate(r.eventDate)}</p>
                    </td>
                    <td className="py-3 px-4 text-slate-700">
                      <p className="font-medium text-slate-900">{r.privateContact.name}</p>
                      <p className="font-mono text-[11px]">{r.privateContact.email}</p>
                      {r.privateContact.phone && (
                        <p className="text-slate-500 tabular-nums">{r.privateContact.phone}</p>
                      )}
                    </td>
                    <td className={`py-3 px-4 whitespace-nowrap ${statusMeta.colorClass}`}>
                      {statusMeta.label}
                    </td>
                  </tr>
                );
              })}
              {(adminTab === 'recovered' ? recoveredReports : reports).length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    No records in this view yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
