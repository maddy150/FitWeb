/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import { DashboardView } from './components/DashboardView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { HealthWorkspaceSection } from './components/HealthWorkspaceSection';
import { LandingPage } from './components/LandingPage';
import { SidebarLayout } from './components/SidebarLayout';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { DemoDataProvider } from './contexts/DemoDataContext';
import type { AppSectionId } from './types/health';
import type { AppDataMode } from './utils/dashboardPersonal';

function FitWebRouter() {
  const { user } = useAuth();
  const [viewMode, setViewMode] = useState<'landing' | 'app'>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('autostart') === '1' || params.get('view') === 'app') {
        return 'app';
      }
    }
    return 'landing';
  });

  const [activeSection, setActiveSection] = useState<AppSectionId>('dashboard');
  const [appDataMode, setAppDataMode] = useState<AppDataMode>('personal');

  useEffect(() => {
    setAppDataMode('personal');
  }, [user?.uid]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [viewMode, activeSection]);

  const handleOpenApp = (section: AppSectionId = 'dashboard') => {
    setActiveSection(section);
    setViewMode('app');
  };

  if (viewMode === 'landing') {
    return <LandingPage onOpenApp={handleOpenApp} />;
  }

  return (
    <SidebarLayout
      activeSection={activeSection}
      onSelectSection={setActiveSection}
      onBackToLanding={() => setViewMode('landing')}
      dataMode={appDataMode}
      onDataModeChange={setAppDataMode}
    >
      {activeSection === 'dashboard' ? (
        <DashboardView
          onNavigate={setActiveSection}
          dataMode={appDataMode}
          onDataModeChange={setAppDataMode}
        />
      ) : (
        <HealthWorkspaceSection
          section={activeSection}
          onNavigate={setActiveSection}
          dataMode={appDataMode}
          onDataModeChange={setAppDataMode}
        />
      )}
    </SidebarLayout>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <DemoDataProvider>
          <FitWebRouter />
        </DemoDataProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
