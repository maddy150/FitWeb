import React, { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bot,
  Dumbbell,
  Flame,
  HeartPulse,
  Home,
  LayoutDashboard,
  Menu,
  Moon,
  Settings,
  UserCheck,
  Utensils,
  Watch,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import type { AppSectionId } from '../types/health';
import { resolveDashboardMode, type DashboardDataMode } from '../utils/dashboardPersonal';

export interface NavItemConfig {
  id: AppSectionId;
  label: string;
  group: 'Overview' | 'Training & Fuel' | 'Intelligence' | 'Account & Sync';
  icon: React.ComponentType<{ className?: string }>;
}

export const NAV_ITEMS: NavItemConfig[] = [
  { id: 'dashboard', label: 'Dashboard', group: 'Overview', icon: LayoutDashboard },
  { id: 'recovery', label: 'Recovery & Readiness', group: 'Overview', icon: HeartPulse },
  { id: 'sleep', label: 'Sleep Analytics', group: 'Overview', icon: Moon },
  { id: 'activity', label: 'Activity Tracking', group: 'Training & Fuel', icon: Flame },
  { id: 'workouts', label: 'Workout Tracking', group: 'Training & Fuel', icon: Dumbbell },
  { id: 'nutrition', label: 'Nutrition Tracking', group: 'Training & Fuel', icon: Utensils },
  { id: 'analytics', label: 'Health Analytics', group: 'Intelligence', icon: BarChart3 },
  { id: 'coach', label: 'AI Coach', group: 'Intelligence', icon: Bot },
  { id: 'devices', label: 'Connected Devices', group: 'Account & Sync', icon: Watch },
  { id: 'profile', label: 'Profile & Settings', group: 'Account & Sync', icon: Settings },
  { id: 'auth', label: 'Sign In / Register', group: 'Account & Sync', icon: UserCheck },
];

const GROUPS: NavItemConfig['group'][] = [
  'Overview',
  'Training & Fuel',
  'Intelligence',
  'Account & Sync',
];

interface SidebarLayoutProps {
  activeSection: AppSectionId;
  onSelectSection: (section: AppSectionId) => void;
  onBackToLanding: () => void;
  dataMode?: DashboardDataMode;
  onDataModeChange?: (mode: DashboardDataMode) => void;
  children: React.ReactNode;
}

export const SidebarLayout: React.FC<SidebarLayoutProps> = ({
  activeSection,
  onSelectSection,
  onBackToLanding,
  dataMode = 'personal',
  onDataModeChange,
  children,
}) => {
  const { user, userBundle, logout } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const activeItem = NAV_ITEMS.find((item) => item.id === activeSection) ?? NAV_ITEMS[0];
  const effectiveMode = resolveDashboardMode({
    isSignedIn: Boolean(user),
    requestedMode: dataMode,
  });
  const isDemoMode = effectiveMode === 'demo';
  const hasPersonalData = Boolean(
    user &&
      userBundle &&
      (userBundle.healthMetrics.length > 0 ||
        userBundle.sleepRecords.length > 0 ||
        userBundle.activityLogs.length > 0 ||
        userBundle.workouts.length > 0 ||
        userBundle.nutritionLogs.length > 0 ||
        (userBundle.bodyMeasurements?.length ?? 0) > 0)
  );

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && mobileMenuOpen) {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileMenuOpen]);

  const handleNavClick = (section: AppSectionId) => {
    onSelectSection(section);
    setMobileMenuOpen(false);
  };

  const renderSidebarNav = () => (
    <div className="flex h-full flex-col justify-between py-5 px-3">
      <div>
        <div className="px-3 pb-5 border-b border-[#1A1D24] flex items-center justify-between">
          <button
            type="button"
            onClick={onBackToLanding}
            className="font-display text-2xl font-bold tracking-tight text-[#F2F4F7] hover:text-[#B8F135] transition-colors cursor-pointer"
          >
            FitWeb
          </button>
          <span className="text-[11px] font-mono text-[#8A94A6]">
            {!user ? 'Demo Sample' : isDemoMode ? 'Demo Mode' : 'Live Cloud'}
          </span>
        </div>

        <nav aria-label="Workspace Navigation" className="mt-5 space-y-6">
          {GROUPS.map((group) => (
            <div key={group}>
              <p className="px-3 text-[11px] font-medium text-[#64748B] mb-1.5">{group}</p>
              <ul className="space-y-0.5">
                {NAV_ITEMS.filter((item) => item.group === group).map((item) => {
                  const Icon = item.icon;
                  const isActive = item.id === activeSection;
                  const label =
                    item.id === 'auth' && user ? 'Account & Session' : item.label;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => handleNavClick(item.id)}
                        aria-current={isActive ? 'page' : undefined}
                        className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap min-h-[40px] ${
                          isActive
                            ? 'bg-[#171B22] text-[#B8F135]'
                            : 'text-[#94A3B8] hover:bg-[#12151B] hover:text-[#F2F4F7]'
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span className="truncate">{label}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
      </div>

      <div className="mt-6 pt-4 border-t border-[#1A1D24] px-3 space-y-2">
        <button
          type="button"
          onClick={onBackToLanding}
          className="w-full flex items-center gap-2.5 rounded-lg border border-[#1E222A] bg-[#101216] px-3 py-2.5 text-xs font-medium text-[#CBD5E1] hover:border-[#333A48] hover:text-[#F2F4F7] transition-colors cursor-pointer min-h-[40px]"
        >
          <Home className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Back to Landing</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#090A0C] text-[#F2F4F7] flex">
      {/* Desktop Persistent Sidebar (256px) */}
      <aside className="hidden lg:block w-64 shrink-0 border-r border-[#1A1D24] bg-[#0B0D10] sticky top-0 h-screen overflow-y-auto">
        {renderSidebarNav()}
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
          />
          <aside className="relative z-10 w-72 max-w-[85vw] bg-[#0B0D10] border-r border-[#1E222A] h-full overflow-y-auto">
            <div className="flex items-center justify-end p-3 pb-0">
              <button
                type="button"
                aria-label="Close navigation drawer"
                onClick={() => setMobileMenuOpen(false)}
                className="flex h-11 w-11 items-center justify-center rounded-lg text-[#94A3B8] hover:bg-[#171B22] hover:text-[#F2F4F7]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {renderSidebarNav()}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Workspace Bar (<= 64px height to respect mobile 15% cap) */}
        <header className="sticky top-0 z-20 h-14 border-b border-[#1A1D24] bg-[#090A0C]/90 backdrop-blur-md px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden flex h-11 w-11 items-center justify-center rounded-lg text-[#E2E8F0] hover:bg-[#14171D] shrink-0"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-[#64748B] shrink-0">FitWeb</span>
              <span className="hidden sm:inline text-[#334155] shrink-0">/</span>
              <h1 className="font-semibold text-[#F2F4F7] truncate">{activeItem.label}</h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            {user && onDataModeChange && (
              <div
                role="group"
                aria-label="Global workspace data mode"
                className="flex items-center gap-0.5 rounded-lg border border-[#1E222A] bg-[#0B0D10] p-0.5"
              >
                <button
                  type="button"
                  aria-pressed={!isDemoMode}
                  onClick={() => onDataModeChange('personal')}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    !isDemoMode
                      ? 'bg-[#171B22] text-[#B8F135]'
                      : 'text-[#94A3B8] hover:text-[#F2F4F7]'
                  }`}
                >
                  Live
                </button>
                <button
                  type="button"
                  aria-pressed={isDemoMode}
                  onClick={() => onDataModeChange('demo')}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    isDemoMode
                      ? 'bg-[#171B22] text-[#F59E0B]'
                      : 'text-[#94A3B8] hover:text-[#F2F4F7]'
                  }`}
                >
                  Demo
                </button>
              </div>
            )}
            <span className="hidden md:inline-flex items-center gap-1.5 text-xs text-[#94A3B8] whitespace-nowrap">
              <Activity
                className={`h-3.5 w-3.5 ${isDemoMode ? 'text-[#F59E0B]' : 'text-[#B8F135]'}`}
                aria-hidden="true"
              />
              <span>
                {isDemoMode
                  ? 'Demonstration Mode — Sample Data'
                  : hasPersonalData
                  ? `Live Personal Cloud · ${userBundle?.profile.displayName || user?.email}`
                  : `Live Personal Cloud (0 Records) · ${user?.email}`}
              </span>
            </span>
            {user ? (
              <button
                type="button"
                onClick={logout}
                className="rounded-lg border border-[#242933] bg-[#111317] px-3.5 py-2 text-xs font-medium text-[#E2E8F0] hover:border-[#B8F135] hover:text-[#B8F135] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sign Out
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onSelectSection('auth')}
                className="rounded-lg border border-[#242933] bg-[#111317] px-3.5 py-2 text-xs font-medium text-[#E2E8F0] hover:border-[#B8F135] hover:text-[#B8F135] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sign In / Register
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8 max-w-[1280px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
};
