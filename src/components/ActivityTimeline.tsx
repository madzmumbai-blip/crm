import { ArrowLeftRight, Calendar, FileText, Mail, PhoneCall } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { apiRequest } from '../lib/api';
import { formatISTDateTime } from '../lib/format';
import type { ActivityRecord, ActivityType } from '../types/crm';

interface ActivityTimelineProps {
  relatedType: 'lead' | 'contact' | 'deal' | 'company';
  relatedId: string;
  relatedLabel: string;
  activities: ActivityRecord[];
  ownerNames: Record<string, string>;
  onLogged: () => void;
  compact?: boolean;
}

const ICON_MAP: Record<ActivityType, typeof PhoneCall> = {
  call: PhoneCall,
  email: Mail,
  meeting: Calendar,
  note: FileText,
  stage_change: ArrowLeftRight,
};

const STYLE_MAP: Record<ActivityType, string> = {
  call: 'bg-info-container text-on-info-container',
  email: 'bg-light-surface-container text-light-on-surface-variant',
  meeting: 'bg-warning-container text-on-warning-container',
  note: 'bg-light-surface-container-high text-light-on-surface',
  stage_change: 'bg-success-container text-on-success-container',
};

const TYPE_LABEL: Record<ActivityType, string> = {
  call: 'Call',
  email: 'Email',
  meeting: 'Meeting',
  note: 'Note',
  stage_change: 'Stage Change',
};

export function ActivityTimeline({
  relatedType,
  relatedId,
  relatedLabel,
  activities,
  ownerNames,
  onLogged,
  compact = false,
}: ActivityTimelineProps) {
  const [filter, setFilter] = useState<'all' | ActivityType>('all');
  const [type, setType] = useState<Exclude<ActivityType, 'stage_change'>>('call');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const visible =
    filter === 'all' ? activities : activities.filter((a) => a.type === filter);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setError('Enter a short summary.');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await apiRequest('/api/activities', {
        method: 'POST',
        body: JSON.stringify({
          type,
          title: title.trim(),
          body: body.trim(),
          relatedType,
          relatedId,
          relatedLabel,
        }),
      });
      setTitle('');
      setBody('');
      onLogged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not log activity.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <form
        onSubmit={handleSubmit}
        className="flex flex-col gap-2.5 p-3.5 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant"
      >
        <div className="flex flex-wrap items-center gap-2">
          {(['call', 'email', 'meeting', 'note'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setType(t)}
              className={`px-2.5 py-1 rounded-[6px] font-body text-[12px] font-semibold transition-colors ${
                type === t
                  ? 'bg-light-primary text-light-on-primary'
                  : 'bg-light-surface text-light-on-surface-variant border border-light-outline-variant hover:text-light-on-surface'
              }`}
            >
              {TYPE_LABEL[t]}
            </button>
          ))}
        </div>
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={`Log ${TYPE_LABEL[type].toLowerCase()} summary...`}
          className="px-3 py-1.5 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[13px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
        />
        <textarea
          rows={compact ? 1 : 2}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Notes or next steps (optional)..."
          className="px-3 py-1.5 rounded-[8px] bg-light-surface border border-light-outline-variant font-body text-[13px] focus:border-light-primary focus:ring-1 focus:ring-light-primary focus:outline-none"
        />
        {error && (
          <p className="font-body text-[12px] text-light-error">{error}</p>
        )}
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving || !title.trim()}
            className="px-3 py-1.5 rounded-[8px] bg-light-primary text-light-on-primary font-body text-[12px] font-semibold hover:bg-light-primary-container disabled:opacity-50"
          >
            {saving ? 'Logging...' : `Log ${TYPE_LABEL[type]}`}
          </button>
        </div>
      </form>

      <div className="flex flex-wrap items-center gap-1.5">
        {(['all', 'call', 'email', 'meeting', 'note', 'stage_change'] as const).map(
          (f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`px-2 py-0.5 rounded-[6px] font-body text-[11px] font-semibold transition-colors ${
                filter === f
                  ? 'bg-light-secondary-container text-light-on-secondary-container'
                  : 'text-light-on-surface-variant hover:bg-light-surface-container-low'
              }`}
            >
              {f === 'all' ? 'All' : TYPE_LABEL[f]}
            </button>
          )
        )}
      </div>

      {visible.length === 0 ? (
        <p className="font-body text-[13px] text-light-on-surface-variant py-3 text-center">
          No {filter === 'all' ? 'activities' : TYPE_LABEL[filter].toLowerCase()} logged yet.
        </p>
      ) : (
        <div className={`flex flex-col divide-y divide-light-outline-variant ${compact ? 'max-h-60 overflow-y-auto' : ''}`}>
          {visible.map((act) => {
            const Icon = ICON_MAP[act.type] || FileText;
            return (
              <div key={act.id} className="py-3 flex items-start gap-2.5">
                <span
                  className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${STYLE_MAP[act.type]}`}
                >
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                </span>
                <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-body text-[13px] font-semibold text-light-on-surface">
                      {act.title}
                    </span>
                    <span className="font-mono text-[11px] text-light-on-surface-variant tabular-nums shrink-0">
                      {formatISTDateTime(act.occurredAt)}
                    </span>
                  </div>
                  {act.body && (
                    <p className="font-body text-[12px] text-light-on-surface-variant whitespace-pre-wrap">
                      {act.body}
                    </p>
                  )}
                  <span className="font-body text-[11px] text-light-on-surface-variant">
                    {TYPE_LABEL[act.type]} · {ownerNames[act.ownerId] || 'User'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
