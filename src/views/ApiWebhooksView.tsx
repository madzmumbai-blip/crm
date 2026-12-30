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
import type {
  ApiKeyRecord,
  IntegrationHealthResponse,
  IntegrationTab,
  WebhookEndpointConfig,
  WebhookEventRecord,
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
  const isAdmin = user.role === 'Admin';

  const [activeTab, setActiveTab] = useState<IntegrationTab>('overview');
  const [health, setHealth] = useState<IntegrationHealthResponse | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);
  const [healthError, setHealthError] = useState<string | null>(null);

  const [apiLogs, setApiLogs] = useState<ApiLogEntry[]>([]);
  const [webhookEvents, setWebhookEvents] = useState<WebhookEventRecord[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookEndpointConfig[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeyRecord[]>([]);

  const [logsLoading, setLogsLoading] = useState(true);
  const [configLoading, setConfigLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setHealthLoading(true);
    setHealthError(null);
    setLogsLoading(true);
    setLoadError(null);

    const logsPromise = apiRequest<{ items: ApiLogEntry[] }>('/api/api-logs')
      .then((res) => {
        setApiLogs(res.items || []);
      })
      .catch((err) => {
        setLoadError(err instanceof Error ? err.message : 'Unable to load API logs.');
      })
      .finally(() => {
        setLogsLoading(false);
      });

    try {
      const healthRes = await apiRequest<IntegrationHealthResponse>('/api/integrations/health');
      setHealth(healthRes);
      setHealthError(null);

      const apiKeysReady = Boolean(healthRes.features?.apiKeysOperational);
      const dbReadyForWebhooks = Boolean(
        healthRes.database?.connected && healthRes.database?.schemaReady
      );

      if (apiKeysReady || dbReadyForWebhooks) {
        setConfigLoading(true);
        const [keysRes, hooksRes, whLogsRes] = await Promise.all([
          isAdmin && apiKeysReady
            ? apiRequest<{ items: ApiKeyRecord[] }>('/api/integrations/api-keys').catch(() => ({
                items: [] as ApiKeyRecord[],
              }))
            : Promise.resolve({ items: [] as ApiKeyRecord[] }),
          isAdmin && dbReadyForWebhooks
            ? apiRequest<{ items: WebhookEndpointConfig[] }>('/api/integrations/webhooks').catch(
                () => ({ items: [] as WebhookEndpointConfig[] })
              )
            : Promise.resolve({ items: [] as WebhookEndpointConfig[] }),
          isAdmin && dbReadyForWebhooks
            ? apiRequest<{ items: WebhookEventRecord[] }>(
                '/api/integrations/webhook-logs'
              ).catch(() => ({ items: [] as WebhookEventRecord[] }))
            : Promise.resolve({ items: [] as WebhookEventRecord[] }),
        ]);

        setApiKeys(keysRes.items || []);
        setWebhooks(hooksRes.items || []);
        setWebhookEvents(whLogsRes.items || []);
      } else {
        setApiKeys([]);
        setWebhooks([]);
        setWebhookEvents([]);
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to check integration service status.';
      setHealthError(message);
      setHealth(null);
      setApiKeys([]);
      setWebhooks([]);
      setWebhookEvents([]);
    } finally {
      setHealthLoading(false);
      setConfigLoading(false);
      await logsPromise;
    }
  }, [isAdmin]);

  useEffect(() => {
    loadAll();
  }, [loadAll, refreshSignal]);

  const allOperational = Boolean(
    health?.features?.webhooksOperational && health?.features?.apiKeysOperational
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-headline text-[24px] leading-[32px] font-semibold text-light-on-surface">
              API &amp; Webhooks
            </h1>
            {isAdmin && !healthLoading && health && (
              <span
                className={`px-2.5 py-0.5 rounded-full font-body text-[11px] font-semibold ${
                  allOperational
                    ? 'bg-success-container text-on-success-container'
                    : 'bg-light-surface-container text-light-on-surface-variant'
                }`}
              >
                {allOperational ? 'Operational' : 'Database Setup Required'}
              </span>
            )}
          </div>
          <p className="font-body text-[14px] text-light-on-surface-variant">
            Manage incoming webhooks, field mappings, scoped API credentials, documentation, and request activity logs.
          </p>
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          className="px-4 py-2.5 rounded-[8px] bg-light-error-container text-light-on-error-container font-body text-[13px]"
        >
          {loadError}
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
          user={user}
          health={health}
          healthLoading={healthLoading}
          apiLogs={apiLogs}
          webhookLogs={webhookEvents}
          logsLoading={logsLoading}
          webhooks={webhooks}
          apiKeys={apiKeys}
          onSwitchTab={setActiveTab}
        />
      )}
      {activeTab === 'webhooks' && (
        <WebhookConfigTab
          user={user}
          health={health}
          healthLoading={healthLoading}
          healthError={healthError}
          webhooks={webhooks}
          webhookEvents={webhookEvents}
          loading={configLoading}
          onRefresh={loadAll}
        />
      )}
      {activeTab === 'api-keys' && (
        <ApiKeysUiTab
          user={user}
          health={health}
          healthLoading={healthLoading}
          healthError={healthError}
          apiKeys={apiKeys}
          loading={configLoading}
          onRefresh={loadAll}
          onNavigate={onNavigate}
        />
      )}
      {activeTab === 'docs' && <ApiDocsTab />}
      {activeTab === 'activity' && (
        <WebhookActivityLogsTab
          apiLogs={apiLogs}
          webhookEvents={webhookEvents}
          loading={logsLoading}
          onRefresh={loadAll}
        />
      )}
    </div>
  );
}
