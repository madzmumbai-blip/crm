/**
 * Meridian CRM — Safe Netlify Blobs Export Utility
 *
 * Exports all CRM record collections from the `meridian-crm` Netlify Blobs store
 * into a timestamped local backup directory (`migration-exports/<timestamp>/`).
 *
 * Security:
 * - Does NOT export plaintext secrets from `meridian-crm-secrets`.
 * - Never modifies or deletes any Netlify Blobs data.
 * - `migration-exports/` is gitignored; do not commit exported backups.
 *
 * Usage (live Netlify site):
 *   NETLIFY_SITE_ID="<site-id>" NETLIFY_AUTH_TOKEN="<pat>" \
 *     npx tsx scripts/migration/export-netlify-blobs.ts
 */

import { getStore } from '@netlify/blobs';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const STORE_NAME = 'meridian-crm';
const COLLECTIONS = [
  'leads',
  'contacts',
  'companies',
  'deals',
  'tasks',
  'activities',
  'logs',
] as const;

type CollectionName = (typeof COLLECTIONS)[number];

interface ExportBundle {
  exportedAt: string;
  sourceStore: string;
  collections: Record<CollectionName, unknown[]>;
  counts: Record<CollectionName, number>;
}

async function listAllKeys(
  store: ReturnType<typeof getStore>,
  prefix: string
): Promise<string[]> {
  const keys: string[] = [];
  let guard = 0;
  for await (const page of store.list({ prefix, paginate: true })) {
    for (const item of page.blobs || []) {
      if (item?.key) keys.push(item.key);
    }
    guard += 1;
    if (guard >= 1000) break;
  }
  return keys;
}

async function main(): Promise<void> {
  const siteID = (process.env.NETLIFY_SITE_ID || '').trim();
  const token = (process.env.NETLIFY_AUTH_TOKEN || '').trim();

  const store =
    siteID && token
      ? getStore({ name: STORE_NAME, consistency: 'strong', siteID, token })
      : getStore({ name: STORE_NAME, consistency: 'strong' });

  console.log(
    `Exporting "${STORE_NAME}" (${siteID && token ? 'remote Netlify site' : 'local/linked runtime'})...`
  );

  const collections = {} as Record<CollectionName, unknown[]>;
  const counts = {} as Record<CollectionName, number>;

  for (const name of COLLECTIONS) {
    const prefix = `${name}/`;
    const keys = await listAllKeys(store, prefix);
    const items: unknown[] = [];

    const BATCH_SIZE = 30;
    for (let i = 0; i < keys.length; i += BATCH_SIZE) {
      const chunk = keys.slice(i, i + BATCH_SIZE);
      const records = await Promise.all(
        chunk.map((key) =>
          store.get(key, { type: 'json', consistency: 'strong' }).catch(() => null)
        )
      );
      for (const rec of records) {
        if (rec && typeof rec === 'object') {
          items.push(rec);
        }
      }
    }

    collections[name] = items;
    counts[name] = items.length;
    console.log(`  - ${name}: ${items.length} record(s)`);
  }

  const exportedAt = new Date().toISOString();
  const safeTimestamp = exportedAt.replace(/[:.]/g, '-');
  const baseDir = path.resolve(process.cwd(), 'migration-exports');
  const outDir = path.resolve(baseDir, safeTimestamp);
  if (!outDir.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid export output path.');
  }
  fs.mkdirSync(outDir, { recursive: true });

  const bundle: ExportBundle = {
    exportedAt,
    sourceStore: STORE_NAME,
    collections,
    counts,
  };

  const payload = JSON.stringify(bundle, null, 2);
  const sha256 = crypto.createHash('sha256').update(payload, 'utf8').digest('hex');

  const exportFile = path.join(outDir, 'export.json');
  const manifestFile = path.join(outDir, 'manifest.json');

  fs.writeFileSync(exportFile, payload, 'utf8');
  fs.writeFileSync(
    manifestFile,
    JSON.stringify(
      {
        exportedAt,
        sourceStore: STORE_NAME,
        counts,
        totalRecords: Object.values(counts).reduce((a, b) => a + b, 0),
        exportFile: path.basename(exportFile),
        sha256,
        secretsExported: false,
      },
      null,
      2
    ),
    'utf8'
  );

  console.log(`\nExport complete.`);
  console.log(`  File:     ${exportFile}`);
  console.log(`  Manifest: ${manifestFile}`);
  console.log(`  SHA-256:  ${sha256}`);
  console.log('Original Netlify Blobs data was NOT modified.');
}

main().catch((err) => {
  console.error('Export failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
