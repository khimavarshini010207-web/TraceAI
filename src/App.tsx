import {
  Bell,
  GitCompareArrows,
  LayoutDashboard,
  Menu,
  PackageCheck,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  AdminOverviewPayload,
  api,
  ApiError,
  DashboardPayload,
  MatchesPayload,
} from './api/client';
import { AdminDashboardView } from './components/AdminDashboardView';
import { DashboardView, WorkspaceTab } from './components/DashboardView';
import { MatchesView } from './components/MatchesView';
import { NotificationsView } from './components/NotificationsView';
import { ReportFormView } from './components/ReportFormView';
import { AdminAuthStatus, NotificationItem, PublicItemReport } from './shared/types';

const NAV_ITEMS: Array<{
  id: WorkspaceTab;
  label: string;
  breadcrumb: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'dashboard', label: 'Dashboard', breadcrumb: 'Overview', icon: LayoutDashboard },
  { id: 'report-lost', label: 'Report Lost', breadcrumb: 'Report Lost Item', icon: Search },
  { id: 'report-found', label: 'Report Found', breadcrumb: 'Report Found Item', icon: PackageCheck },
  { id: 'matches', label: 'AI Matches', breadcrumb: 'Matching Explorer', icon: GitCompareArrows },
  { id: 'notifications', label: 'Notifications', breadcrumb: 'Notification Center', icon: Bell },
  { id: 'admin', label: 'Admin Review', breadcrumb: 'Coordinator Review Desk', icon: ShieldCheck },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [demoResetEnabled, setDemoResetEnabled] = useState(true);
  const [demoResetNotice, setDemoResetNotice] = useState<string | null>(null);

  const [dashboardData, setDashboardData] = useState<DashboardPayload | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(true);
  const [dashboardError, setDashboardError] = useState<string | null>(null);

  const [matchesData, setMatchesData] = useState<MatchesPayload | null>(null);
  const [matchesLoading, setMatchesLoading] = useState(false);
  const [matchesError, setMatchesError] = useState<string | null>(null);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notificationsLoading, setNotificationsLoading] = useState(false);

  const [adminAuthStatus, setAdminAuthStatus] = useState<AdminAuthStatus | null>(null);
  const [adminData, setAdminData] = useState<AdminOverviewPayload | null>(null);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminError, setAdminError] = useState<string | null>(null);

  const [resettingDemo, setResettingDemo] = useState(false);

  const loadHealth = useCallback(async () => {
    try {
      const h = await api.getHealth();
      setDemoResetEnabled(h.demoResetEnabled);
    } catch {
      // Keep default state if health probe fails
    }
  }, []);

  const loadDashboard = useCallback(async () => {
    setDashboardLoading(true);
    setDashboardError(null);
    try {
      const res = await api.getDashboard();
      setDashboardData(res);
    } catch (err) {
      setDashboardError(err instanceof Error ? err.message : 'Failed to load dashboard.');
    } finally {
      setDashboardLoading(false);
    }
  }, []);

  const loadNotifications = useCallback(async () => {
    setNotificationsLoading(true);
    try {
      const res = await api.getNotifications();
      setNotifications(res.notifications);
      setUnreadCount(res.unreadCount);
    } catch {
      // Handled gracefully
    } finally {
      setNotificationsLoading(false);
    }
  }, []);

  const loadMatches = useCallback(async () => {
    setMatchesLoading(true);
    setMatchesError(null);
    try {
      const res = await api.getMatches();
      setMatchesData(res);
    } catch (err) {
      setMatchesError(err instanceof Error ? err.message : 'Failed to load matches.');
    } finally {
      setMatchesLoading(false);
    }
  }, []);

  const loadAdmin = useCallback(async () => {
    setAdminLoading(true);
    setAdminError(null);
    try {
      const status = await api.getAdminAuthStatus();
      setAdminAuthStatus(status);
      if (!status.authenticated) {
        setAdminData(null);
        return;
      }
      const res = await api.getAdminOverview();
      setAdminData(res);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAdminData(null);
        const status = await api.getAdminAuthStatus().catch(() => null);
        if (status) setAdminAuthStatus(status);
      } else {
        setAdminError(err instanceof Error ? err.message : 'Failed to load admin overview.');
      }
    } finally {
      setAdminLoading(false);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadDashboard(), loadNotifications(), loadMatches(), loadAdmin()]);
  }, [loadDashboard, loadNotifications, loadMatches, loadAdmin]);

  useEffect(() => {
    loadHealth();
    loadDashboard();
    loadNotifications();
  }, [loadHealth, loadDashboard, loadNotifications]);

  useEffect(() => {
    if (activeTab === 'matches' && !matchesData) {
      loadMatches();
    } else if (activeTab === 'admin') {
      loadAdmin();
    } else if (activeTab === 'notifications') {
      loadNotifications();
    }
  }, [activeTab, matchesData, loadMatches, loadAdmin, loadNotifications]);

  function handleNavigate(tab: WorkspaceTab) {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  }

  function handleSelectReport(report: PublicItemReport) {
    setSelectedReportId(report.id);
    setActiveTab('matches');
    loadMatches();
  }

  async function handleResetDemo() {
    setDemoResetNotice(null);
    setResettingDemo(true);
    try {
      await api.resetDemoData();
      await refreshAll();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setDemoResetNotice(
          'Sign in at the Admin Review tab as a Coordinator to reset demo data.'
        );
      } else {
        setDemoResetNotice(err instanceof Error ? err.message : 'Unable to reset demo data.');
      }
    } finally {
      setResettingDemo(false);
    }
  }

  async function handleMarkNotificationRead(id: string) {
    await api.markNotificationRead(id);
    await Promise.all([loadNotifications(), loadDashboard()]);
  }

  async function handleMarkAllRead() {
    await api.markAllNotificationsRead();
    await Promise.all([loadNotifications(), loadDashboard()]);
  }

  const currentNav = NAV_ITEMS.find((item) => item.id === activeTab) || NAV_ITEMS[0];

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop Dark Navy Sidebar */}
      <aside
        aria-label="Primary workspace navigation"
        className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-[#0B1220] text-slate-200 border-r border-slate-800"
      >
        <div className="h-16 px-6 flex items-center border-b border-slate-800">
          <button
            type="button"
            onClick={() => handleNavigate('dashboard')}
            className="text-lg font-extrabold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            TRACE <span className="text-lime-400">AI</span>
          </button>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-lime-400 ${
                  isActive
                    ? 'bg-slate-800/90 text-lime-400'
                    : 'text-slate-300 hover:bg-slate-800/50 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </span>
                {item.id === 'notifications' && unreadCount > 0 && (
                  <span className="text-xs font-mono font-semibold text-lime-400 tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 text-xs text-slate-400 space-y-1">
          <p className="font-medium text-slate-200">Human-in-the-Loop</p>
          <p className="leading-relaxed">
            AI surfaces candidate matches and evidence memos. Coordinators authorize every release.
          </p>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-xs bg-[#0B1220] text-slate-200 flex flex-col h-full z-10">
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-800">
              <span className="text-lg font-extrabold text-white">
                TRACE <span className="text-lime-400">AI</span>
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="text-slate-400 hover:text-white p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavigate(item.id)}
                    className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg text-sm font-medium cursor-pointer ${
                      isActive
                        ? 'bg-slate-800 text-lime-400'
                        : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>{item.label}</span>
                    </span>
                    {item.id === 'notifications' && unreadCount > 0 && (
                      <span className="text-xs font-mono font-semibold text-lime-400 tabular-nums">
                        {unreadCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb on left, 1-2 primary actions on right */}
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 text-slate-700 hover:text-slate-950 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <nav aria-label="Breadcrumb" className="text-sm text-slate-500 truncate">
              <span className="font-semibold text-slate-900">TRACE AI</span>
              <span className="mx-2 text-slate-300" aria-hidden="true">
                /
              </span>
              <span className="text-slate-700">{currentNav.breadcrumb}</span>
            </nav>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => handleNavigate('notifications')}
              aria-label={`Notifications (${unreadCount} unread)`}
              className="relative p-2 rounded-lg text-slate-600 hover:text-slate-950 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <Bell className="w-4 h-4" aria-hidden="true" />
              {unreadCount > 0 && (
                <span className="sr-only">{unreadCount} unread notifications</span>
              )}
            </button>
            <button
              type="button"
              onClick={() => handleNavigate('report-lost')}
              className="hidden sm:inline-flex px-4 py-2 text-xs font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Report Lost Item
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 lg:py-8 max-w-7xl w-full mx-auto">
          {activeTab === 'dashboard' && (
            <DashboardView
              data={dashboardData}
              loading={dashboardLoading}
              error={dashboardError}
              resettingDemo={resettingDemo}
              demoResetEnabled={demoResetEnabled}
              demoResetNotice={demoResetNotice}
              onNavigate={handleNavigate}
              onSelectReport={handleSelectReport}
              onResetDemo={handleResetDemo}
              onRetry={loadDashboard}
            />
          )}

          {activeTab === 'report-lost' && (
            <ReportFormView
              key="lost"
              mode="lost"
              onSuccess={() => {
                refreshAll();
              }}
              onViewMatches={() => {
                loadMatches();
                handleNavigate('matches');
              }}
            />
          )}

          {activeTab === 'report-found' && (
            <ReportFormView
              key="found"
              mode="found"
              onSuccess={() => {
                refreshAll();
              }}
              onViewMatches={() => {
                loadMatches();
                handleNavigate('matches');
              }}
            />
          )}

          {activeTab === 'matches' && (
            <MatchesView
              data={matchesData}
              loading={matchesLoading}
              error={matchesError}
              selectedReportId={selectedReportId}
              onClearSelectedReport={() => setSelectedReportId(null)}
              onRefresh={refreshAll}
            />
          )}

          {activeTab === 'notifications' && (
            <NotificationsView
              notifications={notifications}
              loading={notificationsLoading}
              onMarkRead={handleMarkNotificationRead}
              onMarkAllRead={handleMarkAllRead}
              onNavigate={handleNavigate}
            />
          )}

          {activeTab === 'admin' && (
            <AdminDashboardView
              data={adminData}
              authStatus={adminAuthStatus}
              loading={adminLoading}
              error={adminError}
              onRefresh={refreshAll}
              onAuthChanged={loadAdmin}
            />
          )}
        </main>
      </div>
    </div>
  );
}
