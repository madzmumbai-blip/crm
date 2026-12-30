import { useCallback, useEffect, useState } from 'react';
import { AppShell } from './components/AppShell';
import { AuthGate, type AuthStatusResponse } from './components/AuthGate';
import { apiRequest, setAuthToken, setUnauthorizedHandler } from './lib/api';
import type { RouteView, UserRecord } from './types/crm';
import { ApiLogsView } from './views/ApiLogsView';
import { ApiWebhooksView } from './views/ApiWebhooksView';
import { CompaniesView } from './views/CompaniesView';
import { ContactDetailView } from './views/ContactDetailView';
import { ContactsView } from './views/ContactsView';
import { DashboardView } from './views/DashboardView';
import { DealsView } from './views/DealsView';
import { LeadsView } from './views/LeadsView';
import { ReportsSettingsView } from './views/ReportsSettingsView';
import { TasksView } from './views/TasksView';

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [user, setUser] = useState<UserRecord | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<RouteView>('dashboard');
  const [selectedContactId, setSelectedContactId] = useState<string | null>(null);
  const [refreshSignal, setRefreshSignal] = useState(0);

  const loadAuthStatus = useCallback(async () => {
    try {
      setBootError(null);
      const res = await apiRequest<AuthStatusResponse>('/api/auth/status');
      setAuthStatus(res);
    } catch (err) {
      setBootError(
        err instanceof Error ? err.message : 'Unable to connect to the CRM API.'
      );
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthToken(null);
      setUser(null);
      loadAuthStatus();
    });
    loadAuthStatus();
    return () => setUnauthorizedHandler(null);
  }, [loadAuthStatus]);

  function handleNavigate(view: RouteView, entityId?: string) {
    if (view === 'contact-detail' && entityId) {
      setSelectedContactId(entityId);
    }
    setActiveView(view);
  }

  function handleSignOut() {
    void apiRequest('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setAuthToken(null);
    setUser(null);
    setActiveView('dashboard');
    setSelectedContactId(null);
    loadAuthStatus();
  }

  function handleDataChanged() {
    setRefreshSignal((s) => s + 1);
  }

  if (bootError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-light-surface-container-low">
        <div className="max-w-md w-full bg-light-surface border border-light-outline-variant rounded-md p-6 flex flex-col gap-3">
          <h1 className="font-headline text-[18px] font-semibold text-light-on-surface">
            Connection error
          </h1>
          <p className="font-body text-[14px] text-light-on-surface-variant">
            {bootError}
          </p>
          <button
            type="button"
            onClick={loadAuthStatus}
            className="w-fit px-4 py-2 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[14px] font-semibold"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!authStatus) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-light-surface-container-low">
        <span className="font-body text-[14px] text-light-on-surface-variant">
          Loading Meridian CRM...
        </span>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthGate
        status={authStatus}
        onAuthenticated={(authedUser) => {
          setUser(authedUser);
          setActiveView('dashboard');
        }}
      />
    );
  }

  return (
    <AppShell
      user={user}
      activeView={activeView}
      onNavigate={handleNavigate}
      onSignOut={handleSignOut}
      refreshSignal={refreshSignal}
    >
      {activeView === 'dashboard' && (
        <DashboardView
          user={user}
          onNavigate={handleNavigate}
          onDataChanged={handleDataChanged}
          refreshSignal={refreshSignal}
        />
      )}
      {activeView === 'leads' && (
        <LeadsView
          user={user}
          onNavigate={handleNavigate}
          onDataChanged={handleDataChanged}
          refreshSignal={refreshSignal}
        />
      )}
      {activeView === 'deals' && (
        <DealsView
          user={user}
          onNavigate={handleNavigate}
          onDataChanged={handleDataChanged}
          refreshSignal={refreshSignal}
        />
      )}
      {activeView === 'contacts' && (
        <ContactsView
          user={user}
          onNavigate={handleNavigate}
          onDataChanged={handleDataChanged}
          refreshSignal={refreshSignal}
        />
      )}
      {activeView === 'contact-detail' && selectedContactId && (
        <ContactDetailView
          contactId={selectedContactId}
          onNavigate={handleNavigate}
          onDataChanged={handleDataChanged}
          refreshSignal={refreshSignal}
        />
      )}
      {activeView === 'companies' && (
        <CompaniesView
          user={user}
          onDataChanged={handleDataChanged}
          refreshSignal={refreshSignal}
        />
      )}
      {activeView === 'tasks' && (
        <TasksView
          user={user}
          onDataChanged={handleDataChanged}
          refreshSignal={refreshSignal}
        />
      )}
      {activeView === 'reports-settings' && (
        <ReportsSettingsView
          user={user}
          refreshSignal={refreshSignal}
          onNavigate={handleNavigate}
        />
      )}
      {activeView === 'api-webhooks' && (
        <ApiWebhooksView
          user={user}
          refreshSignal={refreshSignal}
          onNavigate={handleNavigate}
        />
      )}
      {activeView === 'api-logs' && (
        <ApiLogsView user={user} refreshSignal={refreshSignal} />
      )}
    </AppShell>
  );
}
