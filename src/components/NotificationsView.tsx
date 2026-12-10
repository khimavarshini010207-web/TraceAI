import { Bell, CheckCheck, CheckCircle2, GitCompareArrows, ShieldCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import { NotificationItem } from '../shared/types';
import { formatTimestamp } from './StatusText';
import { WorkspaceTab } from './DashboardView';

interface NotificationsViewProps {
  notifications: NotificationItem[];
  loading: boolean;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onNavigate: (tab: WorkspaceTab) => void;
}

export function NotificationsView({
  notifications,
  loading,
  onMarkRead,
  onMarkAllRead,
  onNavigate,
}: NotificationsViewProps) {
  const [filter, setFilter] = useState<'all' | 'unread' | 'matches' | 'claims'>('all');

  const filtered = useMemo(() => {
    return notifications.filter((n) => {
      if (filter === 'unread') return !n.read;
      if (filter === 'matches') return n.type === 'candidate_match';
      if (filter === 'claims')
        return (
          n.type === 'claim_submitted' ||
          n.type === 'claim_approved' ||
          n.type === 'claim_rejected'
        );
      return true;
    });
  }, [notifications, filter]);

  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Notification Center</h1>
          <p className="text-sm text-slate-600 mt-1">
            Candidate match alerts, ownership claim updates, and investigation status timeline.
          </p>
        </div>

        <button
          type="button"
          onClick={onMarkAllRead}
          disabled={unreadCount === 0}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
        >
          <CheckCheck className="w-4 h-4" aria-hidden="true" />
          Mark All Read ({unreadCount})
        </button>
      </div>

      {/* Filter Bar */}
      <div className="inline-flex items-center gap-1 p-1 bg-slate-200/80 rounded-lg">
        {(
          [
            { id: 'all', label: 'All Activity' },
            { id: 'unread', label: `Unread (${unreadCount})` },
            { id: 'matches', label: 'Candidate Matches' },
            { id: 'claims', label: 'Claims & Recoveries' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilter(tab.id)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              filter === tab.id
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading && notifications.length === 0 ? (
        <div className="h-48 rounded-xl bg-white border border-slate-200 animate-pulse" />
      ) : filtered.length === 0 ? (
        <div className="rounded-xl bg-white border border-slate-200 p-12 text-center space-y-2">
          <Bell className="w-7 h-7 text-slate-400 mx-auto" aria-hidden="true" />
          <h2 className="text-base font-semibold text-slate-900">No notifications in this view</h2>
          <p className="text-sm text-slate-500">
            New candidate matches and claim review updates will appear here automatically.
          </p>
        </div>
      ) : (
        <div className="rounded-xl bg-white border border-slate-200 divide-y divide-slate-100">
          {filtered.map((item) => (
            <div
              key={item.id}
              className={`p-5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 ${
                item.read ? 'bg-white' : 'bg-lime-50/40'
              }`}
            >
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  {item.type === 'candidate_match' ? (
                    <GitCompareArrows className="w-4 h-4 text-lime-700 shrink-0" aria-hidden="true" />
                  ) : item.type === 'claim_approved' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="w-4 h-4 text-slate-700 shrink-0" aria-hidden="true" />
                  )}
                  <h2 className="text-sm font-semibold text-slate-900">{item.title}</h2>
                </div>

                <p className="text-sm text-slate-600 leading-relaxed">{item.message}</p>

                <p className="text-xs text-slate-500 tabular-nums">
                  Status: <strong className="text-slate-700">{item.investigationStatus}</strong>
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

              <div className="flex items-center gap-3 shrink-0">
                {item.matchId && (
                  <button
                    type="button"
                    onClick={() =>
                      onNavigate(
                        item.type === 'claim_submitted' ? 'admin' : 'matches'
                      )
                    }
                    className="text-xs font-semibold text-slate-900 hover:text-lime-700 whitespace-nowrap cursor-pointer"
                  >
                    {item.type === 'claim_submitted' ? 'Open Review Desk' : 'Inspect Match'}
                  </button>
                )}
                {!item.read && (
                  <button
                    type="button"
                    onClick={() => onMarkRead(item.id)}
                    className="text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap cursor-pointer"
                  >
                    Mark Read
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
