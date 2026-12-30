import {
  BookOpen,
  KeyRound,
  LayoutDashboard,
  ScrollText,
  Webhook,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ApiDocsTab } from '../components/integrations/ApiDocsTab';
import { ApiKeysUiTab } from '../components/integrations/ApiKeysUiTab';
import { IntegrationOverviewTab } from '../components/integrations/IntegrationOverviewTab';
import { WebhookActivityLogsTab } from '../components/integrations/WebhookActivityLogsTab';
import { WebhookConfigTab } from '../components/integrations/WebhookConfigTab';
import { apiRequest } from '../lib/api';
import type { ApiLogEntry, RouteView, UserRecord } from '../types/crm';
import {
  INITIAL_WEBHOOK_DRAFTS,
  type CredentialDraft,
  type IntegrationTab,
  type WebhookEndpointConfig,
  type WebhookEventRecord,
} from '../types/integrations';

interface ApiWebhooksViewProps {
  user: UserRecord;
  refreshSignal: number;
  onNavigate: (view: RouteView) => void;
}

const TABS: Array<{ id: IntegrationTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Integration Dashboard', icon: LayoutDashboard },
  { id: 'webhooks', label: 'Webhooks', icon: Webhook },
  { id: 'api-keys', label: 'API Keys', icon: KeyRound },
  { id: 'docs', label: 'API Docs', icon: BookOpen },
  { id: 'activity', label: 'Activity Logs', icon: ScrollText },
];

export function ApiWebhooksView({
  user,
  refreshSignal,
  onNavigate,
}: ApiWebhooksViewProps) {
  const [activeTab, setActiveTab] = useState<IntegrationTab>('overview');
  const [apiLogs, setApiLogs] = useState<ApiLogEntry[]>([]);
  const [logsLoading, setLogsLoading] = useState(true);
  const [logsError, setLogsError] = useState<string | null>(null);

  // UI-only draft configurations (no backend persistence or secrets stored in browser)
  const [webhooks, setWebhooks] = useState<WebhookEndpointConfig[]>(INITIAL_WEBHOOK_DRAFTS);
  const [credentials, setCredentials] = useState<CredentialDraft[]>([]);
  const [webhookEvents] = useState<WebhookEventRecord[]>([]);

  const loadApiLogs = useCallback(async () => {
    setLogsLoading(true);
    try {
      setLogsError(null);
      const res = await apiRequest<{ items: ApiLogEntry[] }>('/api/api-logs');
      setApiLogs(res.items || []);
    } catch (err) {
      setLogsError(
        err instanceof Error ? err.message : 'Unable to load existing API logs.'
      );
    } finally {
      setLogsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadApiLogs();
  }, [loadApiLogs, refreshSignal]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-headline text-[24px] leading-[32px] font-semibold text-light-on-surface">
              API &amp; Webhooks
            </h1>
            <span className="px-2.5 py-0.5 rounded-full bg-warning-container text-on-warning-container font-body text-[11px] font-semibold">
              Webhook Backend Pending
            </span>
          </div>
          <p className="font-body text-[14px] text-light-on-surface-variant">
            Prepare incoming webhooks, field mappings, scoped credentials, and API documentation for third-party CRM integrations.
          </p>
        </div>
      </div>

      {logsError && (
        <div role="alert" className="px-4 py-2.5 rounded-[8px] bg-light-error-container text-light-on-error-container font-body text-[13px]">
          {logsError}
        </div>
      )}

      {/* Sub-navigation tabs */}
      <nav
        aria-label="API and Webhooks sections"
        className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-light-outline-variant"
      >
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`inline-flex items-center gap-2 px-3.5 py-2.5 rounded-t-[8px] font-body text-[13px] font-semibold transition-colors whitespace-nowrap border-b-2 -mb-[5px] ${
                isActive
                  ? 'border-light-primary text-light-primary bg-light-surface-container-low/70'
                  : 'border-transparent text-light-on-surface-variant hover:text-light-on-surface hover:bg-light-surface-container-low'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Active section */}
      {activeTab === 'overview' && (
        <IntegrationOverviewTab
          apiLogs={apiLogs}
          logsLoading={logsLoading}
          webhooks={webhooks}
          credentialDrafts={credentials}
          onSwitchTab={setActiveTab}
        />
      )}
      {activeTab === 'webhooks' && (
        <WebhookConfigTab
          webhooks={webhooks}
          onChangeWebhooks={setWebhooks}
          webhookEvents={webhookEvents}
        />
      )}
      {activeTab === 'api-keys' && (
        <ApiKeysUiTab
          user={user}
          credentials={credentials}
          onChangeCredentials={setCredentials}
          onNavigate={onNavigate}
        />
      )}
      {activeTab === 'docs' && <ApiDocsTab />}
      {activeTab === 'activity' && (
        <WebhookActivityLogsTab
          apiLogs={apiLogs}
          webhookEvents={webhookEvents}
          loading={logsLoading}
          onRefresh={loadApiLogs}
        />
      )}
    </div>
  );
}
