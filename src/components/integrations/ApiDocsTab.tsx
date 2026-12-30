import { Check, Copy, Lock } from 'lucide-react';
import { useState } from 'react';
import { API_DOC_SPECS, type ApiDocEndpointSpec } from '../../types/integrations';

export function ApiDocsTab() {
  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://<your-domain>';
  const [selectedId, setSelectedId] = useState<string>(API_DOC_SPECS[0].id);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const spec: ApiDocEndpointSpec =
    API_DOC_SPECS.find((s) => s.id === selectedId) || API_DOC_SPECS[0];

  const headerLines = spec.headers
    .map((h) => `  -H "${h.name}: ${h.value}"`)
    .join(' \\\n');
  const curlSnippet = `curl -X ${spec.method} "${origin}${spec.path}" \\\n${headerLines} \\\n  -d '${spec.examplePayload}'`;

  function handleCopy(text: string, key: string) {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1600);
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Endpoint selector */}
      <aside className="lg:col-span-4 bg-light-surface border border-light-outline-variant rounded-md p-3 flex flex-col gap-1.5">
        <div className="px-2 py-1.5 font-body text-[12px] font-semibold text-light-on-surface-variant">
          Endpoints &amp; Webhook Contracts
        </div>
        {API_DOC_SPECS.map((item) => {
          const isSelected = item.id === spec.id;
          const isOperational = item.availability === 'Operational';
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSelectedId(item.id)}
              className={`w-full text-left px-3 py-2.5 rounded-[8px] flex flex-col gap-1 transition-colors ${
                isSelected
                  ? 'bg-light-secondary-container text-light-on-secondary-container'
                  : 'hover:bg-light-surface-container-low text-light-on-surface'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-mono text-[12px] font-semibold truncate">
                  <span className="px-1.5 py-0.5 rounded-[4px] bg-light-primary text-light-on-primary text-[10px]">
                    {item.method}
                  </span>
                  <span className="truncate">{item.path}</span>
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-body text-[12px] opacity-85 truncate">
                  {item.title}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full font-body text-[10px] font-semibold whitespace-nowrap ${
                    isOperational
                      ? 'bg-success-container text-on-success-container'
                      : 'bg-light-surface-container text-light-on-surface-variant'
                  }`}
                >
                  {isOperational ? 'Operational' : 'PostgreSQL'}
                </span>
              </div>
            </button>
          );
        })}
      </aside>

      {/* Endpoint detail */}
      <div className="lg:col-span-8 flex flex-col gap-5 min-w-0">
        <section className="bg-light-surface border border-light-outline-variant rounded-md p-5 flex flex-col gap-4">
          <header className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-1 rounded-[6px] bg-light-primary text-light-on-primary font-mono text-[12px] font-semibold">
                  {spec.method}
                </span>
                <code className="font-mono text-[15px] font-semibold text-light-on-surface break-all">
                  {spec.path}
                </code>
              </div>
              <span
                className={`px-2.5 py-0.5 rounded-full font-body text-[11px] font-semibold whitespace-nowrap ${
                  spec.availability === 'Operational'
                    ? 'bg-success-container text-on-success-container'
                    : 'bg-light-surface-container text-light-on-surface-variant'
                }`}
              >
                {spec.availability}
              </span>
            </div>
            <h2 className="font-headline text-[18px] font-semibold text-light-on-surface">
              {spec.title}
            </h2>
            <p className="font-body text-[13px] leading-[20px] text-light-on-surface-variant">
              {spec.summary}
            </p>
          </header>

          {/* Auth requirements */}
          <div className="px-4 py-3 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-light-primary shrink-0 mt-0.5" aria-hidden="true" />
            <div className="flex flex-col gap-0.5">
              <span className="font-body text-[12px] font-semibold text-light-on-surface">
                Authentication Requirements
              </span>
              <span className="font-body text-[12px] text-light-on-surface-variant">
                {spec.authRequirement}
              </span>
            </div>
          </div>

          {/* Headers */}
          <div className="flex flex-col gap-2">
            <h3 className="font-headline text-[14px] font-semibold text-light-on-surface">
              Request Headers
            </h3>
            <div className="w-full overflow-x-auto border border-light-outline-variant rounded-[8px]">
              <table className="w-full text-left border-collapse">
                <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
                  <tr>
                    <th scope="col" className="px-3.5 py-2 font-body text-[11px] font-semibold text-light-on-surface-variant">Header</th>
                    <th scope="col" className="px-3.5 py-2 font-body text-[11px] font-semibold text-light-on-surface-variant">Value</th>
                    <th scope="col" className="px-3.5 py-2 font-body text-[11px] font-semibold text-light-on-surface-variant">Required</th>
                    <th scope="col" className="px-3.5 py-2 font-body text-[11px] font-semibold text-light-on-surface-variant">Description</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-variant text-[12px]">
                  {spec.headers.map((h) => (
                    <tr key={h.name}>
                      <td className="px-3.5 py-2 font-mono text-light-on-surface whitespace-nowrap">{h.name}</td>
                      <td className="px-3.5 py-2 font-mono text-light-on-surface-variant whitespace-nowrap">{h.value}</td>
                      <td className="px-3.5 py-2 text-light-on-surface whitespace-nowrap">{h.required ? 'Yes' : 'No'}</td>
                      <td className="px-3.5 py-2 text-light-on-surface-variant">{h.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Accepted fields */}
          <div className="flex flex-col gap-2">
            <h3 className="font-headline text-[14px] font-semibold text-light-on-surface">
              Payload Fields
            </h3>
            <div className="w-full overflow-x-auto border border-light-outline-variant rounded-[8px]">
              <table className="w-full text-left border-collapse">
                <thead className="bg-light-surface-container-low border-b border-light-outline-variant">
                  <tr>
                    <th scope="col" className="px-3.5 py-2 font-body text-[11px] font-semibold text-light-on-surface-variant">Field</th>
                    <th scope="col" className="px-3.5 py-2 font-body text-[11px] font-semibold text-light-on-surface-variant">Aliases</th>
                    <th scope="col" className="px-3.5 py-2 font-body text-[11px] font-semibold text-light-on-surface-variant">Type</th>
                    <th scope="col" className="px-3.5 py-2 font-body text-[11px] font-semibold text-light-on-surface-variant">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-variant text-[12px]">
                  {spec.fields.map((f) => (
                    <tr key={f.name}>
                      <td className="px-3.5 py-2 font-mono text-light-primary whitespace-nowrap">{f.name}</td>
                      <td className="px-3.5 py-2 font-mono text-[11px] text-light-on-surface-variant">{f.aliases || '—'}</td>
                      <td className="px-3.5 py-2 font-mono text-[11px] text-light-on-surface whitespace-nowrap">{f.type}</td>
                      <td className="px-3.5 py-2 text-light-on-surface-variant">{f.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Example JSON payload */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-headline text-[14px] font-semibold text-light-on-surface">
                Example JSON Payload
              </h3>
              <button
                type="button"
                onClick={() => handleCopy(spec.examplePayload, `${spec.id}-json`)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] border border-light-outline-variant font-body text-[12px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
              >
                {copiedKey === `${spec.id}-json` ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-success" aria-hidden="true" />
                    <span>Copied JSON</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Copy JSON</span>
                  </>
                )}
              </button>
            </div>
            <pre className="p-3.5 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant font-mono text-[12px] text-light-on-surface overflow-x-auto whitespace-pre">
              {spec.examplePayload}
            </pre>
          </div>

          {/* Example cURL */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-headline text-[14px] font-semibold text-light-on-surface">
                Example Request (cURL)
              </h3>
              <button
                type="button"
                onClick={() => handleCopy(curlSnippet, `${spec.id}-curl`)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] border border-light-outline-variant font-body text-[12px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
              >
                {copiedKey === `${spec.id}-curl` ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-success" aria-hidden="true" />
                    <span>Copied cURL</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Copy cURL</span>
                  </>
                )}
              </button>
            </div>
            <pre className="p-3.5 rounded-[8px] bg-light-surface-container-low border border-light-outline-variant font-mono text-[11px] text-light-on-surface overflow-x-auto whitespace-pre">
              {curlSnippet}
            </pre>
          </div>

          {/* Expected responses */}
          <div className="flex flex-col gap-2.5">
            <h3 className="font-headline text-[14px] font-semibold text-light-on-surface">
              Expected Responses
            </h3>
            {spec.responses.map((res) => {
              const isOk = res.status >= 200 && res.status < 300;
              const copyId = `${spec.id}-res-${res.status}`;
              return (
                <div
                  key={res.status}
                  className="border border-light-outline-variant rounded-[8px] overflow-hidden"
                >
                  <div className="px-3.5 py-2 bg-light-surface-container-low border-b border-light-outline-variant flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-full font-mono text-[11px] font-semibold ${
                          isOk
                            ? 'bg-success-container text-on-success-container'
                            : 'bg-light-error-container text-light-on-error-container'
                        }`}
                      >
                        {res.status}
                      </span>
                      <span className="font-body text-[12px] font-semibold text-light-on-surface">
                        {res.label}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(res.body, copyId)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-[6px] border border-light-outline-variant bg-light-surface font-body text-[11px] font-semibold text-light-on-surface hover:bg-light-surface-container-low"
                    >
                      {copiedKey === copyId ? (
                        <>
                          <Check className="w-3 h-3 text-success" aria-hidden="true" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" aria-hidden="true" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="p-3 font-mono text-[11px] text-light-on-surface overflow-x-auto whitespace-pre bg-light-surface">
                    {res.body}
                  </pre>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
