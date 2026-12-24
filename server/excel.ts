import ExcelJS from 'exceljs';
import type { Response } from 'express';
import type {
  ActivityRecord,
  CompanyRecord,
  ContactRecord,
  DealRecord,
  DealStage,
  LeadRecord,
  LeadSource,
  StoredUser,
  TaskRecord,
} from './types';

export type DateRangeKey = 'all' | 'last-30' | 'last-90' | 'this-quarter' | 'ytd' | 'custom';

export interface ParsedDateRange {
  key: DateRangeKey;
  label: string;
  from?: string;
  to?: string;
  startMs: number | null;
  endMs: number | null;
}

export const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function getISTDayKey(input: string | Date): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function getISTMonthKey(input: string | Date): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  }).format(date);
}

export function formatISTMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  const d = new Date(Date.UTC(y, m - 1, 15));
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    month: 'short',
  }).format(d);
}

export function getRecentMonths(count: number): string[] {
  const now = new Date();
  const months: string[] = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 15);
    months.push(getISTMonthKey(d));
  }
  return months;
}

export function istDayStartMs(dateStr: string): number | null {
  if (!DATE_ONLY_RE.test(dateStr)) return null;
  const ms = Date.parse(`${dateStr}T00:00:00.000+05:30`);
  return Number.isNaN(ms) ? null : ms;
}

export function istDayEndMs(dateStr: string): number | null {
  if (!DATE_ONLY_RE.test(dateStr)) return null;
  const ms = Date.parse(`${dateStr}T23:59:59.999+05:30`);
  return Number.isNaN(ms) ? null : ms;
}

function cleanStr(input: unknown, maxLen: number): string {
  return typeof input === 'string' ? input.trim().slice(0, maxLen) : '';
}

export function parseDateRange(
  rawRange: unknown,
  rawFrom?: unknown,
  rawTo?: unknown
): ParsedDateRange {
  const keyCandidate = cleanStr(rawRange, 24) as DateRangeKey;
  const validKeys: DateRangeKey[] = ['all', 'last-30', 'last-90', 'this-quarter', 'ytd', 'custom'];
  const key: DateRangeKey = validKeys.includes(keyCandidate) ? keyCandidate : 'all';

  const now = Date.now();
  const todayIST = getISTDayKey(new Date(now));
  const [curYear, curMonth] = todayIST.split('-').map(Number);

  if (key === 'last-30') {
    const startDate = getISTDayKey(new Date(now - 29 * 86400000));
    return {
      key,
      label: 'Last 30 Days',
      from: startDate,
      to: todayIST,
      startMs: istDayStartMs(startDate),
      endMs: istDayEndMs(todayIST),
    };
  }
  if (key === 'last-90') {
    const startDate = getISTDayKey(new Date(now - 89 * 86400000));
    return {
      key,
      label: 'Last 90 Days',
      from: startDate,
      to: todayIST,
      startMs: istDayStartMs(startDate),
      endMs: istDayEndMs(todayIST),
    };
  }
  if (key === 'this-quarter') {
    const qStartMonth = Math.floor((curMonth - 1) / 3) * 3 + 1;
    const startDate = `${curYear}-${String(qStartMonth).padStart(2, '0')}-01`;
    const qNum = Math.floor((curMonth - 1) / 3) + 1;
    return {
      key,
      label: `This Quarter (Q${qNum} ${curYear})`,
      from: startDate,
      to: todayIST,
      startMs: istDayStartMs(startDate),
      endMs: istDayEndMs(todayIST),
    };
  }
  if (key === 'ytd') {
    const startDate = `${curYear}-01-01`;
    return {
      key,
      label: `Year to Date (${curYear})`,
      from: startDate,
      to: todayIST,
      startMs: istDayStartMs(startDate),
      endMs: istDayEndMs(todayIST),
    };
  }
  if (key === 'custom') {
    const fromStr = cleanStr(rawFrom, 20);
    const toStr = cleanStr(rawTo, 20);
    const startMs = fromStr ? istDayStartMs(fromStr) : null;
    const endMs = toStr ? istDayEndMs(toStr) : null;
    if (startMs !== null && endMs !== null && startMs > endMs) {
      return {
        key: 'custom',
        label: `${toStr} to ${fromStr}`,
        from: toStr,
        to: fromStr,
        startMs: istDayStartMs(toStr),
        endMs: istDayEndMs(fromStr),
      };
    }
    const label =
      fromStr && toStr
        ? `${fromStr} to ${toStr}`
        : fromStr
        ? `From ${fromStr}`
        : toStr
        ? `Through ${toStr}`
        : 'All Time';
    return {
      key: startMs !== null || endMs !== null ? 'custom' : 'all',
      label,
      from: startMs !== null ? fromStr : undefined,
      to: endMs !== null ? toStr : undefined,
      startMs,
      endMs,
    };
  }

  return {
    key: 'all',
    label: 'All Time',
    startMs: null,
    endMs: null,
  };
}

export function isDateInRange(value: string | undefined | null, range: ParsedDateRange): boolean {
  if (range.startMs === null && range.endMs === null) return true;
  if (!value) return false;
  const trimmed = value.trim();
  const ms = DATE_ONLY_RE.test(trimmed)
    ? Date.parse(`${trimmed}T12:00:00.000+05:30`)
    : new Date(trimmed).getTime();
  if (Number.isNaN(ms)) return false;
  if (range.startMs !== null && ms < range.startMs) return false;
  if (range.endMs !== null && ms > range.endMs) return false;
  return true;
}

export function getMonthsForRange(range: ParsedDateRange): string[] {
  const now = new Date();
  const currentMonthKey = getISTMonthKey(now);
  const [curYear, curMonth] = currentMonthKey.split('-').map(Number);

  let startYm: string;
  let endYm = currentMonthKey;

  if (range.key === 'ytd') {
    startYm = `${curYear}-01`;
  } else if (range.key === 'this-quarter') {
    const qStartMonth = Math.floor((curMonth - 1) / 3) * 3 + 1;
    startYm = `${curYear}-${String(qStartMonth).padStart(2, '0')}`;
  } else if (range.key === 'custom' && range.from) {
    startYm = range.from.slice(0, 7);
    if (range.to) endYm = range.to.slice(0, 7);
  } else if (range.key === 'last-30') {
    return getRecentMonths(2);
  } else if (range.key === 'last-90') {
    return getRecentMonths(4);
  } else {
    return getRecentMonths(6);
  }

  const [sy, sm] = startYm.split('-').map(Number);
  const [ey, em] = endYm.split('-').map(Number);
  if (!sy || !sm || !ey || !em) return getRecentMonths(6);

  const months: string[] = [];
  let y = sy;
  let m = sm;
  let guard = 0;
  while ((y < ey || (y === ey && m <= em)) && guard < 24) {
    months.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    guard += 1;
  }
  if (months.length === 0) return getRecentMonths(6);
  return months.length > 12 ? months.slice(months.length - 12) : months;
}

export function isInReportRange(iso: string, range: string): boolean {
  return isDateInRange(iso, parseDateRange(range));
}

function isFormulaLike(text: string): boolean {
  return /^[=+\-@\t\r]/.test(text);
}

function setSafeTextCell(
  cell: ExcelJS.Cell,
  value: string | undefined | null,
  forceTextFormat = false
): void {
  const str = value === undefined || value === null ? '' : String(value);
  cell.value = str;
  if (forceTextFormat || isFormulaLike(str)) {
    cell.numFmt = '@';
  }
  cell.alignment = { vertical: 'middle', wrapText: false };
}

function setInrCurrencyCell(cell: ExcelJS.Cell, value: number | undefined | null): void {
  if (value === undefined || value === null || !Number.isFinite(Number(value))) {
    cell.value = '';
    return;
  }
  cell.value = Number(value);
  cell.numFmt = '"₹"#,##,##0';
  cell.alignment = { vertical: 'middle', horizontal: 'right' };
}

function toExcelISTDate(input: string | undefined | null, dateOnly = false): Date | null {
  if (!input) return null;
  const trimmed = String(input).trim();
  if (!trimmed) return null;
  if (DATE_ONLY_RE.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d, 0, 0, 0));
  }
  const dt = new Date(trimmed);
  if (Number.isNaN(dt.getTime())) return null;
  const shifted = new Date(dt.getTime() + IST_OFFSET_MS);
  if (dateOnly) {
    return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()));
  }
  return new Date(
    Date.UTC(
      shifted.getUTCFullYear(),
      shifted.getUTCMonth(),
      shifted.getUTCDate(),
      shifted.getUTCHours(),
      shifted.getUTCMinutes()
    )
  );
}

function setISTDateCell(cell: ExcelJS.Cell, input: string | undefined | null, includeTime = false): void {
  const d = toExcelISTDate(input, !includeTime);
  if (!d) {
    cell.value = '';
    return;
  }
  cell.value = d;
  cell.numFmt = includeTime ? 'dd-mmm-yyyy hh:mm' : 'dd-mmm-yyyy';
  cell.alignment = { vertical: 'middle', horizontal: 'left' };
}

function styleSheetHeaderRow(sheet: ExcelJS.Worksheet, columnCount: number): void {
  const headerRow = sheet.getRow(1);
  headerRow.height = 24;
  headerRow.eachCell({ includeEmpty: false }, (cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0037B0' } };
    cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF002D90' } },
      bottom: { style: 'thin', color: { argb: 'FF002D90' } },
      left: { style: 'thin', color: { argb: 'FF1D4ED8' } },
      right: { style: 'thin', color: { argb: 'FF1D4ED8' } },
    };
  });

  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  if (columnCount > 0) {
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: columnCount },
    };
  }
}

function styleDataRowBorders(row: ExcelJS.Row, rowIndex: number): void {
  const isEven = rowIndex % 2 === 0;
  row.height = 20;
  row.eachCell({ includeEmpty: true }, (cell) => {
    if (isEven) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8F9FC' } };
    }
    cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF191B23' } };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FFE2E1ED' } } };
  });
}

export function getConvertedLeadIds(activities: ActivityRecord[]): Set<string> {
  const set = new Set<string>();
  for (const act of activities) {
    if (act.relatedType === 'lead' && act.title.startsWith('Lead converted')) {
      set.add(act.relatedId);
    }
  }
  return set;
}

export function buildLeadsSheet(
  wb: ExcelJS.Workbook,
  rows: LeadRecord[],
  ownerNames: Record<string, string>,
  convertedIds: Set<string>
): void {
  const sheet = wb.addWorksheet('Leads');
  const headers = [
    'Lead ID',
    'External ID',
    'Name',
    'Company',
    'Role',
    'Phone',
    'Email',
    'Location',
    'Source',
    'Status',
    'Converted',
    'Estimated Value (INR)',
    'Owner',
    'Notes',
    'Created (IST)',
    'Updated (IST)',
  ];
  sheet.addRow(headers);
  styleSheetHeaderRow(sheet, headers.length);

  rows.forEach((l, idx) => {
    const row = sheet.addRow([]);
    const isConverted = Boolean(l.convertedAt) || Boolean(l.convertedContactId) || convertedIds.has(l.id);
    setSafeTextCell(row.getCell(1), l.id, true);
    setSafeTextCell(row.getCell(2), l.externalId || '', true);
    setSafeTextCell(row.getCell(3), l.name);
    setSafeTextCell(row.getCell(4), l.company);
    setSafeTextCell(row.getCell(5), l.role);
    setSafeTextCell(row.getCell(6), l.phone, true);
    setSafeTextCell(row.getCell(7), l.email);
    setSafeTextCell(row.getCell(8), l.location);
    setSafeTextCell(row.getCell(9), l.sourceLabel || l.source);
    setSafeTextCell(row.getCell(10), l.status);
    setSafeTextCell(row.getCell(11), isConverted ? 'Yes' : 'No');
    setInrCurrencyCell(row.getCell(12), l.value);
    setSafeTextCell(row.getCell(13), ownerNames[l.ownerId] || l.ownerId);
    setSafeTextCell(row.getCell(14), l.notes || '');
    setISTDateCell(row.getCell(15), l.createdAt, true);
    setISTDateCell(row.getCell(16), l.updatedAt, true);
    styleDataRowBorders(row, idx + 2);
  });

  [16, 18, 22, 24, 18, 18, 26, 18, 18, 14, 12, 20, 20, 32, 20, 20].forEach((w, i) => {
    sheet.getColumn(i + 1).width = w;
  });
}

export function buildContactsSheet(
  wb: ExcelJS.Workbook,
  rows: ContactRecord[],
  ownerNames: Record<string, string>
): void {
  const sheet = wb.addWorksheet('Contacts');
  const headers = [
    'Contact ID',
    'Name',
    'Company',
    'Title / Role',
    'Email',
    'Phone',
    'Location',
    'Source',
    'Status',
    'Owner',
    'Created (IST)',
    'Updated (IST)',
  ];
  sheet.addRow(headers);
  styleSheetHeaderRow(sheet, headers.length);

  rows.forEach((c, idx) => {
    const row = sheet.addRow([]);
    setSafeTextCell(row.getCell(1), c.id, true);
    setSafeTextCell(row.getCell(2), c.name);
    setSafeTextCell(row.getCell(3), c.companyName);
    setSafeTextCell(row.getCell(4), c.role);
    setSafeTextCell(row.getCell(5), c.email);
    setSafeTextCell(row.getCell(6), c.phone, true);
    setSafeTextCell(row.getCell(7), c.location);
    setSafeTextCell(row.getCell(8), c.source);
    setSafeTextCell(row.getCell(9), c.status);
    setSafeTextCell(row.getCell(10), ownerNames[c.ownerId] || c.ownerId);
    setISTDateCell(row.getCell(11), c.createdAt, true);
    setISTDateCell(row.getCell(12), c.updatedAt, true);
    styleDataRowBorders(row, idx + 2);
  });

  [16, 22, 24, 20, 26, 18, 18, 18, 14, 20, 20, 20].forEach((w, i) => {
    sheet.getColumn(i + 1).width = w;
  });
}

export function buildCompaniesSheet(
  wb: ExcelJS.Workbook,
  rows: CompanyRecord[],
  ownerNames: Record<string, string>
): void {
  const sheet = wb.addWorksheet('Companies');
  const headers = [
    'Company ID',
    'Name',
    'Industry',
    'Tier',
    'Employees',
    'Annual Revenue (INR)',
    'Location',
    'Website',
    'Owner',
    'Created (IST)',
    'Updated (IST)',
  ];
  sheet.addRow(headers);
  styleSheetHeaderRow(sheet, headers.length);

  rows.forEach((co, idx) => {
    const row = sheet.addRow([]);
    setSafeTextCell(row.getCell(1), co.id, true);
    setSafeTextCell(row.getCell(2), co.name);
    setSafeTextCell(row.getCell(3), co.industry);
    setSafeTextCell(row.getCell(4), co.tier);
    const empCell = row.getCell(5);
    empCell.value = Number.isFinite(co.employees) ? co.employees : 0;
    empCell.numFmt = '#,##0';
    empCell.alignment = { vertical: 'middle', horizontal: 'right' };
    setInrCurrencyCell(row.getCell(6), co.annualRevenue);
    setSafeTextCell(row.getCell(7), co.location);
    setSafeTextCell(row.getCell(8), co.website);
    setSafeTextCell(row.getCell(9), ownerNames[co.ownerId] || co.ownerId);
    setISTDateCell(row.getCell(10), co.createdAt, true);
    setISTDateCell(row.getCell(11), co.updatedAt, true);
    styleDataRowBorders(row, idx + 2);
  });

  [16, 26, 18, 14, 12, 22, 18, 28, 20, 20, 20].forEach((w, i) => {
    sheet.getColumn(i + 1).width = w;
  });
}

export function buildDealsSheet(
  wb: ExcelJS.Workbook,
  rows: DealRecord[],
  ownerNames: Record<string, string>
): void {
  const sheet = wb.addWorksheet('Deals');
  const headers = [
    'Deal ID',
    'Title',
    'Company',
    'Stage',
    'Value (INR)',
    'Close Date (IST)',
    'Owner',
    'Created (IST)',
    'Updated (IST)',
  ];
  sheet.addRow(headers);
  styleSheetHeaderRow(sheet, headers.length);

  rows.forEach((d, idx) => {
    const row = sheet.addRow([]);
    setSafeTextCell(row.getCell(1), d.id, true);
    setSafeTextCell(row.getCell(2), d.title);
    setSafeTextCell(row.getCell(3), d.companyName);
    setSafeTextCell(row.getCell(4), d.stage);
    setInrCurrencyCell(row.getCell(5), d.value);
    setISTDateCell(row.getCell(6), d.closeDate, false);
    setSafeTextCell(row.getCell(7), ownerNames[d.ownerId] || d.ownerId);
    setISTDateCell(row.getCell(8), d.createdAt, true);
    setISTDateCell(row.getCell(9), d.updatedAt, true);
    styleDataRowBorders(row, idx + 2);
  });

  [16, 28, 24, 14, 20, 16, 20, 20, 20].forEach((w, i) => {
    sheet.getColumn(i + 1).width = w;
  });
}

export function buildTasksSheet(
  wb: ExcelJS.Workbook,
  rows: TaskRecord[],
  ownerNames: Record<string, string>
): void {
  const sheet = wb.addWorksheet('Tasks');
  const headers = [
    'Task ID',
    'Title',
    'Status',
    'Due Date & Time (IST)',
    'Related To',
    'Owner',
    'Created (IST)',
    'Updated (IST)',
  ];
  sheet.addRow(headers);
  styleSheetHeaderRow(sheet, headers.length);

  rows.forEach((t, idx) => {
    const row = sheet.addRow([]);
    setSafeTextCell(row.getCell(1), t.id, true);
    setSafeTextCell(row.getCell(2), t.title);
    setSafeTextCell(row.getCell(3), t.status === 'completed' ? 'Completed' : 'Open');
    setISTDateCell(row.getCell(4), t.dueAt, true);
    setSafeTextCell(row.getCell(5), t.relatedLabel || '');
    setSafeTextCell(row.getCell(6), ownerNames[t.ownerId] || t.ownerId);
    setISTDateCell(row.getCell(7), t.createdAt, true);
    setISTDateCell(row.getCell(8), t.updatedAt, true);
    styleDataRowBorders(row, idx + 2);
  });

  [16, 34, 14, 22, 24, 20, 20, 20].forEach((w, i) => {
    sheet.getColumn(i + 1).width = w;
  });
}

export function buildActivitiesSheet(
  wb: ExcelJS.Workbook,
  rows: ActivityRecord[],
  ownerNames: Record<string, string>
): void {
  const sheet = wb.addWorksheet('Activities');
  const headers = [
    'Activity ID',
    'Type',
    'Title',
    'Details',
    'Related Type',
    'Related Record',
    'Owner',
    'Occurred (IST)',
  ];
  sheet.addRow(headers);
  styleSheetHeaderRow(sheet, headers.length);

  rows.forEach((a, idx) => {
    const row = sheet.addRow([]);
    setSafeTextCell(row.getCell(1), a.id, true);
    setSafeTextCell(row.getCell(2), a.type);
    setSafeTextCell(row.getCell(3), a.title);
    setSafeTextCell(row.getCell(4), a.body);
    setSafeTextCell(row.getCell(5), a.relatedType);
    setSafeTextCell(row.getCell(6), a.relatedLabel || a.relatedId);
    setSafeTextCell(row.getCell(7), ownerNames[a.ownerId] || a.ownerId);
    setISTDateCell(row.getCell(8), a.occurredAt, true);
    styleDataRowBorders(row, idx + 2);
  });

  [16, 14, 28, 40, 14, 24, 20, 20].forEach((w, i) => {
    sheet.getColumn(i + 1).width = w;
  });
}

export function buildSummarySheet(
  wb: ExcelJS.Workbook,
  params: {
    user: StoredUser;
    range: ParsedDateRange;
    leads: LeadRecord[];
    contacts: ContactRecord[];
    companies: CompanyRecord[];
    deals: DealRecord[];
    tasks: TaskRecord[];
    activities: ActivityRecord[];
    convertedIds: Set<string>;
  }
): void {
  const { user, range, leads, contacts, companies, deals, tasks, activities, convertedIds } = params;
  const sheet = wb.addWorksheet('Summary');
  sheet.views = [{ state: 'frozen', ySplit: 1 }];

  sheet.mergeCells('A1:D1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = 'Meridian CRM — Executive Summary Report';
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0037B0' } };
  titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
  sheet.getRow(1).height = 28;

  const nowStr = new Date().toISOString();
  const metaRows: Array<[string, string | Date]> = [
    ['Generated At (IST)', toExcelISTDate(nowStr, false) || nowStr],
    ['Generated By', `${user.name} (${user.role})`],
    ['Access Scope', user.role === 'Sales' ? 'Owned Records Only' : 'All Workspace Records'],
    ['Date Range', range.label],
    ['Currency / Timezone', 'INR (₹) / Asia/Kolkata (IST)'],
  ];

  metaRows.forEach(([label, val], idx) => {
    const r = sheet.getRow(idx + 2);
    setSafeTextCell(r.getCell(1), label);
    r.getCell(1).font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF434655' } };
    if (val instanceof Date) {
      r.getCell(2).value = val;
      r.getCell(2).numFmt = 'dd-mmm-yyyy hh:mm';
    } else {
      setSafeTextCell(r.getCell(2), val);
    }
    r.height = 19;
  });

  const kpiHeaderRowIdx = 8;
  const kpiHeader = sheet.getRow(kpiHeaderRowIdx);
  ['Metric', 'Value', 'Definition / Notes', 'Module'].forEach((h, i) => {
    const c = kpiHeader.getCell(i + 1);
    c.value = h;
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0037B0' } };
    c.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    c.alignment = { vertical: 'middle', horizontal: 'left' };
  });
  kpiHeader.height = 22;

  const convertedLeads = leads.filter(
    (l) => Boolean(l.convertedAt) || Boolean(l.convertedContactId) || convertedIds.has(l.id)
  ).length;
  const conversionRate = leads.length > 0 ? convertedLeads / leads.length : 0;
  const openDeals = deals.filter((d) => d.stage !== 'Won' && d.stage !== 'Lost');
  const wonDeals = deals.filter((d) => d.stage === 'Won');
  const lostDeals = deals.filter((d) => d.stage === 'Lost');
  const pipelineValue = openDeals.reduce((sum, d) => sum + d.value, 0);
  const wonRevenue = wonDeals.reduce((sum, d) => sum + d.value, 0);
  const openTasksCount = tasks.filter((t) => t.status === 'open').length;

  const kpiRows: Array<{ label: string; value: number; format: 'int' | 'inr' | 'pct'; note: string; mod: string }> = [
    { label: 'Total Leads', value: leads.length, format: 'int', note: 'Leads matching selected date range', mod: 'Leads' },
    { label: 'Converted Leads', value: convertedLeads, format: 'int', note: 'Leads converted via Convert Lead workflow', mod: 'Leads' },
    { label: 'Conversion Rate', value: conversionRate, format: 'pct', note: 'Converted leads / total leads', mod: 'Leads' },
    { label: 'Open Deals', value: openDeals.length, format: 'int', note: 'Deals not in Won or Lost stage', mod: 'Deals' },
    { label: 'Pipeline Value (INR)', value: pipelineValue, format: 'inr', note: 'Total value of deals not Won or Lost', mod: 'Deals' },
    { label: 'Won Deals', value: wonDeals.length, format: 'int', note: 'Closed-won deals', mod: 'Deals' },
    { label: 'Won Revenue (INR)', value: wonRevenue, format: 'inr', note: 'Total value of Won deals', mod: 'Deals' },
    { label: 'Lost Deals', value: lostDeals.length, format: 'int', note: 'Closed-lost deals', mod: 'Deals' },
    { label: 'Contacts', value: contacts.length, format: 'int', note: 'Active CRM contacts', mod: 'Contacts' },
    { label: 'Companies', value: companies.length, format: 'int', note: 'Account records', mod: 'Companies' },
    { label: 'Open Tasks', value: openTasksCount, format: 'int', note: `${tasks.length} total tasks`, mod: 'Tasks' },
    { label: 'Activities Logged', value: activities.length, format: 'int', note: 'Calls, emails, meetings, notes & stage changes', mod: 'Activities' },
  ];

  kpiRows.forEach((k, idx) => {
    const r = sheet.getRow(kpiHeaderRowIdx + 1 + idx);
    setSafeTextCell(r.getCell(1), k.label);
    const valCell = r.getCell(2);
    if (k.format === 'inr') {
      setInrCurrencyCell(valCell, k.value);
    } else if (k.format === 'pct') {
      valCell.value = k.value;
      valCell.numFmt = '0.0%';
      valCell.alignment = { vertical: 'middle', horizontal: 'right' };
    } else {
      valCell.value = k.value;
      valCell.numFmt = '#,##0';
      valCell.alignment = { vertical: 'middle', horizontal: 'right' };
    }
    setSafeTextCell(r.getCell(3), k.note);
    setSafeTextCell(r.getCell(4), k.mod);
    styleDataRowBorders(r, idx + 2);
  });

  const stageHeaderIdx = kpiHeaderRowIdx + kpiRows.length + 2;
  const stageHeader = sheet.getRow(stageHeaderIdx);
  ['Deal Stage', 'Deal Count', 'Stage Value (INR)', 'Share of Deals'].forEach((h, i) => {
    const c = stageHeader.getCell(i + 1);
    c.value = h;
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0037B0' } };
    c.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    c.alignment = { vertical: 'middle', horizontal: 'left' };
  });
  stageHeader.height = 22;

  const stagesList: DealStage[] = ['New', 'Qualified', 'Proposal', 'Negotiation', 'Won', 'Lost'];
  stagesList.forEach((stage, idx) => {
    const stageDeals = deals.filter((d) => d.stage === stage);
    const totalVal = stageDeals.reduce((s, d) => s + d.value, 0);
    const r = sheet.getRow(stageHeaderIdx + 1 + idx);
    setSafeTextCell(r.getCell(1), stage);
    r.getCell(2).value = stageDeals.length;
    r.getCell(2).numFmt = '#,##0';
    r.getCell(2).alignment = { vertical: 'middle', horizontal: 'right' };
    setInrCurrencyCell(r.getCell(3), totalVal);
    r.getCell(4).value = deals.length > 0 ? stageDeals.length / deals.length : 0;
    r.getCell(4).numFmt = '0.0%';
    r.getCell(4).alignment = { vertical: 'middle', horizontal: 'right' };
    styleDataRowBorders(r, idx + 2);
  });

  const sourceHeaderIdx = stageHeaderIdx + stagesList.length + 2;
  const sourceHeader = sheet.getRow(sourceHeaderIdx);
  ['Lead Source', 'Lead Count', 'Converted', 'Conversion Rate'].forEach((h, i) => {
    const c = sourceHeader.getCell(i + 1);
    c.value = h;
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0037B0' } };
    c.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    c.alignment = { vertical: 'middle', horizontal: 'left' };
  });
  sourceHeader.height = 22;

  const sourceList: LeadSource[] = [
    'Inbound Web',
    'Outbound SDR',
    'Partner Referral',
    'Events & Webinars',
  ];
  sourceList.forEach((source, idx) => {
    const srcLeads = leads.filter((l) => l.source === source);
    const srcConv = srcLeads.filter(
      (l) => Boolean(l.convertedAt) || Boolean(l.convertedContactId) || convertedIds.has(l.id)
    ).length;
    const r = sheet.getRow(sourceHeaderIdx + 1 + idx);
    setSafeTextCell(r.getCell(1), source);
    r.getCell(2).value = srcLeads.length;
    r.getCell(2).numFmt = '#,##0';
    r.getCell(2).alignment = { vertical: 'middle', horizontal: 'right' };
    r.getCell(3).value = srcConv;
    r.getCell(3).numFmt = '#,##0';
    r.getCell(3).alignment = { vertical: 'middle', horizontal: 'right' };
    r.getCell(4).value = srcLeads.length > 0 ? srcConv / srcLeads.length : 0;
    r.getCell(4).numFmt = '0.0%';
    r.getCell(4).alignment = { vertical: 'middle', horizontal: 'right' };
    styleDataRowBorders(r, idx + 2);
  });

  sheet.getColumn(1).width = 26;
  sheet.getColumn(2).width = 22;
  sheet.getColumn(3).width = 38;
  sheet.getColumn(4).width = 18;
}

export async function sendWorkbook(
  res: Response,
  wb: ExcelJS.Workbook,
  filename: string
): Promise<void> {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const buffer = await wb.xlsx.writeBuffer();
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(Buffer.from(buffer));
}
