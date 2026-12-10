import { AlertCircle, CheckCircle2, Lock, ShieldCheck, X } from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import { api, CreateClaimResponse } from '../api/client';
import { CandidateMatch, PublicItemReport } from '../shared/types';

interface ClaimModalProps {
  match: CandidateMatch;
  lostReport: PublicItemReport;
  foundReport: PublicItemReport;
  onClose: () => void;
  onSubmitted: () => void;
}

export function ClaimModal({
  match,
  lostReport,
  foundReport,
  onClose,
  onSubmitted,
}: ClaimModalProps) {
  const [claimantName, setClaimantName] = useState('');
  const [claimantEmail, setClaimantEmail] = useState('');
  const [claimantPhone, setClaimantPhone] = useState('');
  const [serialOrUniqueId, setSerialOrUniqueId] = useState('');
  const [privateEvidence, setPrivateEvidence] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CreateClaimResponse | null>(null);

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (claimantName.trim().length < 2) {
      setError('Please enter your full name.');
      return;
    }
    if (!claimantEmail.includes('@')) {
      setError('Please enter a valid contact email.');
      return;
    }
    if (privateEvidence.trim().length < 12) {
      setError('Please describe private ownership clues (at least 12 characters).');
      return;
    }

    setSubmitting(true);
    try {
      const response = await api.createClaim({
        matchId: match.id,
        claimantName: claimantName.trim(),
        claimantEmail: claimantEmail.trim(),
        claimantPhone: claimantPhone.trim() || undefined,
        serialOrUniqueId: serialOrUniqueId.trim() || undefined,
        privateEvidence: privateEvidence.trim(),
      });
      setResult(response);
      onSubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit ownership claim.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="claim-modal-title"
    >
      <div className="w-full max-w-xl rounded-xl bg-white border border-slate-200 shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 bg-[#0B1220] text-white">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-lime-400" aria-hidden="true" />
            <h2 id="claim-modal-title" className="text-base font-semibold">
              Submit Private Ownership Verification
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="text-slate-400 hover:text-white transition-colors p-1 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {result ? (
          <div className="p-6 space-y-4">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Claim Queued for Human Review
                </h3>
                <p className="text-sm text-slate-600 mt-1">
                  Claim <span className="font-mono text-slate-900">{result.claim.id}</span> is now{' '}
                  <strong>Pending Human Review</strong>. Your private evidence and contact details
                  stay hidden from public reports.
                </p>
              </div>
            </div>

            {result.aiVerificationStatus === 'completed' ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
                Verification Agent generated an advisory alignment memo (
                <strong className="text-slate-900">{result.claim.alignmentLevel}</strong>) for the
                review coordinator. Final approval and property release require human inspection.
              </div>
            ) : (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                Verification Agent could not evaluate automatically ({result.aiError}). Your claim
                has still been securely queued for direct human coordinator review.
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-6 space-y-4" noValidate>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5 text-xs space-y-1">
              <p className="font-semibold text-slate-900">
                Claiming: {foundReport.itemName}
              </p>
              <p className="text-slate-600">
                Matched against Lost Report: {lostReport.itemName} (Similarity Index:{' '}
                <span className="font-mono tabular-nums">{match.similarityIndex}</span>)
              </p>
            </div>

            <div className="flex items-start gap-2 text-xs text-slate-600">
              <Lock className="w-4 h-4 text-slate-700 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Private evidence and contact details are never displayed publicly. Verification
                Agent prepares an advisory summary, and only a human coordinator can approve
                release.
              </span>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="claimant-name" className="block text-xs font-medium text-slate-900">
                  Full Name <span className="text-rose-600">*</span>
                </label>
                <input
                  id="claimant-name"
                  type="text"
                  required
                  value={claimantName}
                  onChange={(e) => setClaimantName(e.target.value)}
                  placeholder="Your full name"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-400/50"
                />
              </div>

              <div>
                <label htmlFor="claimant-email" className="block text-xs font-medium text-slate-900">
                  Private Email <span className="text-rose-600">*</span>
                </label>
                <input
                  id="claimant-email"
                  type="email"
                  required
                  value={claimantEmail}
                  onChange={(e) => setClaimantEmail(e.target.value)}
                  placeholder="name@university.edu"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-400/50"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="claimant-phone" className="block text-xs font-medium text-slate-900">
                  Phone (Optional)
                </label>
                <input
                  id="claimant-phone"
                  type="tel"
                  value={claimantPhone}
                  onChange={(e) => setClaimantPhone(e.target.value)}
                  placeholder="+1 (555) 000-0000"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-400/50"
                />
              </div>

              <div>
                <label htmlFor="serial-id" className="block text-xs font-medium text-slate-900">
                  Serial / Device / Engraving ID (Optional)
                </label>
                <input
                  id="serial-id"
                  type="text"
                  value={serialOrUniqueId}
                  onChange={(e) => setSerialOrUniqueId(e.target.value)}
                  placeholder="e.g., BT name, serial tail, initials"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-400/50"
                />
              </div>
            </div>

            <div>
              <label htmlFor="private-evidence" className="block text-xs font-medium text-slate-900">
                Private Ownership Evidence <span className="text-rose-600">*</span>
              </label>
              <textarea
                id="private-evidence"
                rows={4}
                required
                value={privateEvidence}
                onChange={(e) => setPrivateEvidence(e.target.value)}
                placeholder="Describe non-public proof: items inside pockets, lock-screen wallpaper, internal sticker/tape, exact scuff location, or proof of purchase details..."
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-400/50"
              />
            </div>

            <div className="pt-2 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 text-sm font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 transition-colors cursor-pointer disabled:opacity-60"
              >
                {submitting ? 'Evaluating & Submitting...' : 'Submit Claim for Review'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
