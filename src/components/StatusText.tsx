import { ReportStatus, ReportType, VerificationAlignmentLevel } from '../shared/types';

export function formatShortDate(isoDate: string): string {
  if (!isoDate) return '—';
  const parsed = new Date(isoDate.length === 10 ? `${isoDate}T12:00:00Z` : isoDate);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatTimestamp(isoString: string): string {
  if (!isoString) return '—';
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return isoString;
  return parsed.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function getStatusDisplay(status: ReportStatus): { label: string; colorClass: string } {
  switch (status) {
    case 'open':
      return { label: 'Open Investigation', colorClass: 'text-slate-700' };
    case 'matched':
      return { label: 'Candidate Match Found', colorClass: 'text-lime-700 font-semibold' };
    case 'claim_pending':
      return { label: 'Claim Pending Review', colorClass: 'text-amber-700 font-semibold' };
    case 'recovered':
      return { label: 'Recovered & Closed', colorClass: 'text-emerald-700 font-semibold' };
    case 'archived':
      return { label: 'Archived', colorClass: 'text-slate-500' };
  }
}

export function getTypeLabel(type: ReportType): { label: string; colorClass: string } {
  return type === 'lost'
    ? { label: 'Lost Report', colorClass: 'text-rose-700 font-semibold' }
    : { label: 'Found Report', colorClass: 'text-emerald-700 font-semibold' };
}

export function getAlignmentDisplay(level: VerificationAlignmentLevel | null): {
  label: string;
  colorClass: string;
} {
  switch (level) {
    case 'strong':
      return { label: 'Strong Evidence Alignment', colorClass: 'text-emerald-700 font-semibold' };
    case 'partial':
      return { label: 'Partial Evidence Alignment', colorClass: 'text-amber-700 font-semibold' };
    case 'weak':
      return { label: 'Weak Evidence Alignment', colorClass: 'text-rose-700 font-semibold' };
    case 'insufficient':
    default:
      return { label: 'Insufficient Private Clues', colorClass: 'text-slate-600 font-medium' };
  }
}
