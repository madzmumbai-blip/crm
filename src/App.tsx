import { useState } from 'react';
import { AppShell } from './components/AppShell';
import { DEMO_USER, resetDemoData } from './lib/api';
import type { RouteView } from './types/crm';
import { CompaniesView } from './views/CompaniesView';
import { ContactDetailView } from './views/ContactDetailView';
import { ContactsView } from './views/ContactsView';
import { DashboardView } from './views/DashboardView';
import { DealsView } from './views/DealsView';
import { LeadsView } from './views/LeadsView';
import { ReportsSettingsView } from './views/ReportsSettingsView';
import { TasksView } from './views/TasksView';

export default function App() {
  const user = DEMO_USER;
  const [activeView, setActiveView] = useState<RouteView>('dashboard');
  const [selectedContactId, setSelectedContactId] = useState<string | null>(null);
  const [refreshSignal, setRefreshSignal] = useState(0);

  function handleNavigate(view: RouteView, entityId?: string) {
    if (view === 'contact-detail' && entityId) {
      setSelectedContactId(entityId);
    }
    setActiveView(view);
  }

  function handleResetDemo() {
    resetDemoData();
    setSelectedContactId(null);
    setActiveView('dashboard');
    setRefreshSignal((s) => s + 1);
  }

  function handleDataChanged() {
    setRefreshSignal((s) => s + 1);
  }

  return (
    <AppShell
      user={user}
      activeView={activeView}
      onNavigate={handleNavigate}
      onResetDemo={handleResetDemo}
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
          onResetDemo={handleResetDemo}
          refreshSignal={refreshSignal}
        />
      )}
    </AppShell>
  );
}
