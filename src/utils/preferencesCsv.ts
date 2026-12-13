import { unzipSync, strFromU8 } from 'fflate';
import { ExtendedDispatcher } from '../appTypes';
import { validPreferredTimes } from '../solver/utils/shiftUtils';
import { selectableChannels, timeSlots } from '../constants';

export type ImportFormat = 'compact' | 'matrix' | 'mixed';

export interface PreferencePatch {
  preferredChannels?: string[];
  preferredTimeBlocks?: string[];
  minimumRadioOnly?: boolean;
  wantsExtraUtility?: boolean;
  excludeFromAutoSchedule?: boolean;
}

export interface ParsedPreferenceRow {
  rowNumber: number;
  badgeNumber?: number;
  id?: string;
  name?: string;
  /** Values explicitly present in the row */
  patch: PreferencePatch;
  /** Fields whose columns existed in the file, even if blank on this row */
  presentColumns: {
    channels: boolean;
    timeBlocks: boolean;
    minimumRadioOnly: boolean;
    wantsExtraUtility: boolean;
    excludeFromAutoSchedule: boolean;
  };
  warnings: string[];
}

export interface ParsedPreferencesFile {
  fileName: string;
  format: ImportFormat;
  rows: ParsedPreferenceRow[];
  fileWarnings: string[];
  error?: string;
}

export interface MatchedRowPreview {
  rowNumber: number;
  dispatcherIndex: number;
  dispatcher: ExtendedDispatcher;
  matchedBy: 'badge' | 'id' | 'name';
  nextValues: Required<PreferencePatch>;
  changedFields: Array<keyof PreferencePatch>;
  warnings: string[];
}

export interface UnmatchedRowPreview {
  rowNumber: number;
  identifier: string;
  reason: string;
}

export interface ImportPreviewResult {
  matched: MatchedRowPreview[];
  changed: MatchedRowPreview[];
  unmatched: UnmatchedRowPreview[];
  warningCount: number;
}

const CHANNEL_SET = new Set<string>(selectableChannels);
const TIME_SLOT_SET = new Set<string>(timeSlots);

const BADGE_HEADERS = new Set([
  'badge',
  'badge number',
  'badge #',
  'badge no',
  'badgenumber',
  'what is your badge number?',
]);

const ID_HEADERS = new Set([
  'id',
  'display name',
  'short name',
  'dispatcher id',
  'initials',
]);

const NAME_HEADERS = new Set([
  'name',
  'full name',
  'dispatcher name',
  'dispatcher',
  'what is your name?',
]);

const CHANNELS_HEADERS = new Set([
  'preferred channels',
  'channels',
  'channel priority',
  'channel preferences',
  'preferred channel',
]);

const TIME_BLOCKS_HEADERS = new Set([
  'preferred time blocks',
  'time blocks',
  'preferred times',
  'time preferences',
  'preferred time slots',
  'time slots',
]);

const MIN_RADIO_HEADERS = new Set([
  'minimum radio only',
  'min radio only',
  'minimum radio',
  'min radio',
  'minimumradioonly',
]);

const EXTRA_UTILITY_HEADERS = new Set([
  'extra utility',
  'wants extra utility',
  'wantsextrautility',
  'would you like to work extra utility if it is available?',
]);

const EXCLUDE_HEADERS = new Set([
  'exclude from auto-schedule',
  'exclude from auto schedule',
  'exclude',
  'excludefromautoschedule',
]);

function normalizeHeader(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function normalizeNameKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

function parseBadgeDigits(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const m = raw.trim().match(/\d+/);
  return m ? parseInt(m[0], 10) : undefined;
}

function parseBooleanCell(raw: string | undefined): boolean | undefined {
  if (!raw) return undefined;
  const v = raw.trim().toLowerCase();
  if (!v) return undefined;
  if (['yes', 'y', 'true', '1', 'x', '✓', '✔'].includes(v)) return true;
  if (['no', 'n', 'false', '0'].includes(v)) return false;
  return undefined;
}

function parseRankValue(raw: string | undefined): number | 'selected' | undefined {
  if (!raw) return undefined;
  const v = raw.trim().toLowerCase();
  if (!v) return undefined;
  if (['no', 'n', 'false', '0', '-', 'none'].includes(v)) return undefined;
  const numMatch = v.match(/^(\d+)(?:st|nd|rd|th)?$/);
  if (numMatch) {
    const n = parseInt(numMatch[1], 10);
    return n > 0 ? n : undefined;
  }
  if (['yes', 'y', 'true', 'x', '✓', '✔'].includes(v)) return 'selected';
  return undefined;
}

/**
 * Normalize flexible time block strings like "7:30-9:30", "0730 - 0930", "0730–0930"
 * into canonical "HHMM-HHMM" format.
 */
export function normalizeTimeBlockToken(raw: string): string | null {
  const cleaned = raw.trim().replace(/[–—]/g, '-').replace(/\s+/g, '');
  if (!cleaned) return null;
  if (TIME_SLOT_SET.has(cleaned)) return cleaned;

  const match = cleaned.match(/^(\d{1,2}):?(\d{2})-(\d{1,2}):?(\d{2})$/);
  if (!match) return null;
  const sh = match[1].padStart(2, '0');
  const sm = match[2];
  const eh = match[3].padStart(2, '0');
  const em = match[4];
  const candidate = `${sh}${sm}-${eh}${em}`;
  return TIME_SLOT_SET.has(candidate) ? candidate : null;
}

export function parseDelimitedText(text: string): string[][] {
  const cleaned = text.replace(/^\uFEFF/, '');
  // Auto-detect delimiter from first non-empty line (comma vs tab)
  const firstLine = cleaned.split(/\r?\n/, 1)[0] ?? '';
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  const delimiter = tabCount > commaCount ? '\t' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const c = cleaned[i];
    if (c === '"') {
      if (inQuotes && cleaned[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (c === delimiter && !inQuotes) {
      row.push(field);
      field = '';
    } else if ((c === '\n' || c === '\r') && !inQuotes) {
      if (c === '\r' && cleaned[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim() !== '')) {
        rows.push(row);
      }
      row = [];
    } else {
      field += c;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) {
      rows.push(row);
    }
  }
  return rows;
}

function colLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

/**
 * Minimal XLSX first-sheet reader using fflate + DOMParser (zero extra dependencies).
 */
export function parseXlsxBuffer(buffer: ArrayBuffer): string[][] {
  const entries = unzipSync(new Uint8Array(buffer));
  const parser = new DOMParser();

  // Shared strings table (optional in xlsx)
  const sharedStrings: string[] = [];
  const ssBytes = entries['xl/sharedStrings.xml'];
  if (ssBytes) {
    const ssDoc = parser.parseFromString(strFromU8(ssBytes), 'application/xml');
    const siNodes = ssDoc.getElementsByTagName('si');
    for (let i = 0; i < siNodes.length; i++) {
      const tNodes = siNodes[i].getElementsByTagName('t');
      let text = '';
      for (let j = 0; j < tNodes.length; j++) {
        text += tNodes[j].textContent ?? '';
      }
      sharedStrings.push(text);
    }
  }

  // Locate first worksheet path
  let sheetPath = 'xl/worksheets/sheet1.xml';
  if (!entries[sheetPath]) {
    const found = Object.keys(entries)
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
      .sort()[0];
    if (found) sheetPath = found;
  }
  const sheetBytes = entries[sheetPath];
  if (!sheetBytes) {
    throw new Error('Could not find a worksheet inside this Excel file.');
  }

  const sheetDoc = parser.parseFromString(strFromU8(sheetBytes), 'application/xml');
  const rowNodes = sheetDoc.getElementsByTagName('row');
  const rows: string[][] = [];

  for (let r = 0; r < rowNodes.length; r++) {
    const cellNodes = rowNodes[r].getElementsByTagName('c');
    const row: string[] = [];
    let fallbackCol = 0;

    for (let c = 0; c < cellNodes.length; c++) {
      const cell = cellNodes[c];
      const ref = cell.getAttribute('r') ?? '';
      const colMatch = ref.match(/^([A-Z]+)/i);
      const colIdx = colMatch ? colLettersToIndex(colMatch[1].toUpperCase()) : fallbackCol;
      fallbackCol = colIdx + 1;

      while (row.length < colIdx) row.push('');

      const type = cell.getAttribute('t');
      let val = '';
      if (type === 's') {
        const vNode = cell.getElementsByTagName('v')[0];
        const idx = vNode ? parseInt(vNode.textContent ?? '', 10) : NaN;
        val = Number.isNaN(idx) ? '' : (sharedStrings[idx] ?? '');
      } else if (type === 'inlineStr') {
        const tNodes = cell.getElementsByTagName('t');
        for (let k = 0; k < tNodes.length; k++) {
          val += tNodes[k].textContent ?? '';
        }
      } else if (type === 'b') {
        const vNode = cell.getElementsByTagName('v')[0];
        val = vNode?.textContent === '1' ? 'TRUE' : 'FALSE';
      } else {
        const vNode = cell.getElementsByTagName('v')[0];
        val = vNode?.textContent ?? '';
      }
      row[colIdx] = val;
    }

    if (row.some((cell) => cell.trim() !== '')) {
      rows.push(row);
    }
  }

  return rows;
}

export function parsePreferencesTable(rawRows: string[][], fileName: string): ParsedPreferencesFile {
  if (rawRows.length < 2) {
    return {
      fileName,
      format: 'compact',
      rows: [],
      fileWarnings: [],
      error: 'The file has no data rows. Make sure it includes a header row and at least one dispatcher.',
    };
  }

  const headerRow = rawRows[0];
  const normalizedHeaders = headerRow.map(normalizeHeader);

  const badgeCols: number[] = [];
  const idCols: number[] = [];
  const nameCols: number[] = [];
  let compactChannelsCol = -1;
  let compactTimeBlocksCol = -1;
  let minRadioCol = -1;
  let extraUtilityCol = -1;
  let excludeCol = -1;

  const matrixChannelCols: Array<{ index: number; channel: string }> = [];
  const matrixTimeCols: Array<{ index: number; slot: string }> = [];

  normalizedHeaders.forEach((h, idx) => {
    if (!h) return;
    if (BADGE_HEADERS.has(h)) badgeCols.push(idx);
    else if (ID_HEADERS.has(h)) idCols.push(idx);
    else if (NAME_HEADERS.has(h)) nameCols.push(idx);
    else if (CHANNELS_HEADERS.has(h) && compactChannelsCol === -1) compactChannelsCol = idx;
    else if (TIME_BLOCKS_HEADERS.has(h) && compactTimeBlocksCol === -1) compactTimeBlocksCol = idx;
    else if (MIN_RADIO_HEADERS.has(h) && minRadioCol === -1) minRadioCol = idx;
    else if (EXTRA_UTILITY_HEADERS.has(h) && extraUtilityCol === -1) extraUtilityCol = idx;
    else if (EXCLUDE_HEADERS.has(h) && excludeCol === -1) excludeCol = idx;
    else {
      const upper = h.toUpperCase();
      if (CHANNEL_SET.has(upper)) {
        matrixChannelCols.push({ index: idx, channel: upper });
      } else {
        const slot = normalizeTimeBlockToken(h);
        if (slot) {
          matrixTimeCols.push({ index: idx, slot });
        }
      }
    }
  });

  const hasIdentity = badgeCols.length > 0 || idCols.length > 0 || nameCols.length > 0;
  if (!hasIdentity) {
    return {
      fileName,
      format: 'compact',
      rows: [],
      fileWarnings: [],
      error: 'No identifier column found. Include at least one of: Badge, ID (Display Name), or Name.',
    };
  }

  const hasCompactPrefs = compactChannelsCol !== -1 || compactTimeBlocksCol !== -1;
  const hasMatrixPrefs = matrixChannelCols.length > 0 || matrixTimeCols.length > 0;
  const hasFlagPrefs = minRadioCol !== -1 || extraUtilityCol !== -1 || excludeCol !== -1;

  if (!hasCompactPrefs && !hasMatrixPrefs && !hasFlagPrefs) {
    return {
      fileName,
      format: 'compact',
      rows: [],
      fileWarnings: [],
      error:
        'No preference columns found. Include columns like Preferred Channels, Preferred Time Blocks, channel columns (SW, CE, SE, NE, NW, MT), time block columns (0730-0930), Minimum Radio Only, or Extra Utility.',
    };
  }

  const format: ImportFormat =
    hasCompactPrefs && hasMatrixPrefs ? 'mixed' : hasMatrixPrefs ? 'matrix' : 'compact';

  const presentColumns = {
    channels: compactChannelsCol !== -1 || matrixChannelCols.length > 0,
    timeBlocks: compactTimeBlocksCol !== -1 || matrixTimeCols.length > 0,
    minimumRadioOnly: minRadioCol !== -1,
    wantsExtraUtility: extraUtilityCol !== -1,
    excludeFromAutoSchedule: excludeCol !== -1,
  };

  const rows: ParsedPreferenceRow[] = [];

  for (let i = 1; i < rawRows.length; i++) {
    const cells = rawRows[i];
    const rowNumber = i + 1;
    const warnings: string[] = [];

    const firstNonEmpty = (cols: number[]): string | undefined => {
      for (const c of cols) {
        const v = (cells[c] ?? '').trim();
        if (v) return v;
      }
      return undefined;
    };

    const badgeRaw = firstNonEmpty(badgeCols);
    const badgeNumber = parseBadgeDigits(badgeRaw);
    const id = firstNonEmpty(idCols)?.toUpperCase();
    const name = firstNonEmpty(nameCols);

    const patch: PreferencePatch = {};

    // Channels: compact column takes precedence if populated, otherwise matrix columns
    if (compactChannelsCol !== -1) {
      const raw = (cells[compactChannelsCol] ?? '').trim();
      if (raw) {
        const tokens = raw.split(/[,;/|]+/).map((t) => t.trim().toUpperCase()).filter(Boolean);
        const valid: string[] = [];
        for (const t of tokens) {
          if (CHANNEL_SET.has(t)) {
            if (!valid.includes(t)) valid.push(t);
          } else {
            warnings.push(`Unknown channel "${t}" ignored`);
          }
        }
        patch.preferredChannels = valid;
      }
    } else if (matrixChannelCols.length > 0) {
      const ranked: Array<{ channel: string; rank: number; order: number }> = [];
      const unranked: string[] = [];
      matrixChannelCols.forEach(({ index, channel }, order) => {
        const parsed = parseRankValue(cells[index]);
        if (typeof parsed === 'number') {
          ranked.push({ channel, rank: parsed, order });
        } else if (parsed === 'selected') {
          unranked.push(channel);
        }
      });
      if (ranked.length > 0 || unranked.length > 0) {
        ranked.sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.order - b.order));
        const combined = [...ranked.map((r) => r.channel), ...unranked];
        patch.preferredChannels = Array.from(new Set(combined));
      }
    }

    // Time blocks: compact column takes precedence if populated, otherwise matrix columns
    if (compactTimeBlocksCol !== -1) {
      const raw = (cells[compactTimeBlocksCol] ?? '').trim();
      if (raw) {
        const tokens = raw.split(/[,;/|]+/).map((t) => t.trim()).filter(Boolean);
        const valid: string[] = [];
        for (const t of tokens) {
          const normalized = normalizeTimeBlockToken(t);
          if (normalized) {
            if (!valid.includes(normalized)) valid.push(normalized);
          } else {
            warnings.push(`Unknown time block "${t}" ignored`);
          }
        }
        patch.preferredTimeBlocks = valid;
      }
    } else if (matrixTimeCols.length > 0) {
      const ranked: Array<{ slot: string; rank: number; order: number }> = [];
      const unranked: string[] = [];
      matrixTimeCols.forEach(({ index, slot }, order) => {
        const parsed = parseRankValue(cells[index]);
        if (typeof parsed === 'number') {
          ranked.push({ slot, rank: parsed, order });
        } else if (parsed === 'selected') {
          unranked.push(slot);
        }
      });
      if (ranked.length > 0 || unranked.length > 0) {
        ranked.sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.order - b.order));
        const combined = [...ranked.map((r) => r.slot), ...unranked];
        patch.preferredTimeBlocks = Array.from(new Set(combined));
      }
    }

    // Boolean flags
    if (minRadioCol !== -1) {
      const raw = (cells[minRadioCol] ?? '').trim();
      if (raw) {
        const parsed = parseBooleanCell(raw);
        if (parsed !== undefined) patch.minimumRadioOnly = parsed;
        else warnings.push(`Unrecognized Minimum Radio value "${raw}" ignored`);
      }
    }

    if (extraUtilityCol !== -1) {
      const raw = (cells[extraUtilityCol] ?? '').trim();
      if (raw) {
        const parsed = parseBooleanCell(raw);
        if (parsed !== undefined) patch.wantsExtraUtility = parsed;
        else warnings.push(`Unrecognized Extra Utility value "${raw}" ignored`);
      }
    }

    if (excludeCol !== -1) {
      const raw = (cells[excludeCol] ?? '').trim();
      if (raw) {
        const parsed = parseBooleanCell(raw);
        if (parsed !== undefined) patch.excludeFromAutoSchedule = parsed;
        else warnings.push(`Unrecognized Exclude value "${raw}" ignored`);
      }
    }

    rows.push({
      rowNumber,
      badgeNumber,
      id,
      name,
      patch,
      presentColumns,
      warnings,
    });
  }

  return {
    fileName,
    format,
    rows,
    fileWarnings: [],
  };
}

export async function parsePreferencesFile(file: File): Promise<ParsedPreferencesFile> {
  const lower = file.name.toLowerCase();
  try {
    if (lower.endsWith('.xlsx')) {
      const buffer = await file.arrayBuffer();
      const rawRows = parseXlsxBuffer(buffer);
      return parsePreferencesTable(rawRows, file.name);
    }
    if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
      const text = await file.text();
      const rawRows = parseDelimitedText(text);
      return parsePreferencesTable(rawRows, file.name);
    }
    return {
      fileName: file.name,
      format: 'compact',
      rows: [],
      fileWarnings: [],
      error: 'Unsupported file type. Upload a .csv, .tsv, or .xlsx spreadsheet.',
    };
  } catch (err) {
    return {
      fileName: file.name,
      format: 'compact',
      rows: [],
      fileWarnings: [],
      error: err instanceof Error ? err.message : 'Could not read spreadsheet file.',
    };
  }
}

function arraysEqual(a: string[] | undefined, b: string[] | undefined): boolean {
  const aa = a ?? [];
  const bb = b ?? [];
  if (aa.length !== bb.length) return false;
  for (let i = 0; i < aa.length; i++) {
    if (aa[i] !== bb[i]) return false;
  }
  return true;
}

export function buildImportPreview(
  parsed: ParsedPreferencesFile,
  dispatchers: ExtendedDispatcher[],
  clearOnBlank: boolean
): ImportPreviewResult {
  const byBadge = new Map<number, number>();
  const byId = new Map<string, number>();
  const byName = new Map<string, number>();

  dispatchers.forEach((d, idx) => {
    if (typeof d.badgeNumber === 'number' && !Number.isNaN(d.badgeNumber) && !byBadge.has(d.badgeNumber)) {
      byBadge.set(d.badgeNumber, idx);
    }
    if (d.id) {
      const key = d.id.trim().toUpperCase();
      if (!byId.has(key)) byId.set(key, idx);
    }
    if (d.name) {
      const key = normalizeNameKey(d.name);
      if (!byName.has(key)) byName.set(key, idx);
    }
  });

  const matched: MatchedRowPreview[] = [];
  const unmatched: UnmatchedRowPreview[] = [];
  const seenDispatcherIndices = new Set<number>();
  let warningCount = parsed.fileWarnings.length;

  for (const row of parsed.rows) {
    let dispatcherIndex: number | undefined;
    let matchedBy: 'badge' | 'id' | 'name' | undefined;

    if (row.badgeNumber !== undefined && byBadge.has(row.badgeNumber)) {
      dispatcherIndex = byBadge.get(row.badgeNumber);
      matchedBy = 'badge';
    } else if (row.id && byId.has(row.id)) {
      dispatcherIndex = byId.get(row.id);
      matchedBy = 'id';
    } else if (row.name && byName.has(normalizeNameKey(row.name))) {
      dispatcherIndex = byName.get(normalizeNameKey(row.name));
      matchedBy = 'name';
    }

    if (dispatcherIndex === undefined || !matchedBy) {
      const identifier =
        [row.id, row.name, row.badgeNumber !== undefined ? `#${row.badgeNumber}` : undefined]
          .filter(Boolean)
          .join(' · ') || '(blank identifier)';
      unmatched.push({
        rowNumber: row.rowNumber,
        identifier,
        reason: 'No matching dispatcher in roster',
      });
      continue;
    }

    const warnings = [...row.warnings];
    if (seenDispatcherIndices.has(dispatcherIndex)) {
      warnings.push('Duplicate row for this dispatcher (later row overrides earlier)');
    }
    seenDispatcherIndices.add(dispatcherIndex);

    const dispatcher = dispatchers[dispatcherIndex];
    const currentChannels = (dispatcher.preferredChannels ?? []).filter((c) => c !== 'RELIEF');
    const currentTimeBlocks = dispatcher.preferredTimeBlocks ?? [];
    const currentMinRadio = Boolean(dispatcher.minimumRadioOnly);
    const currentExtraUtility = Boolean(dispatcher.wantsExtraUtility);
    const currentExclude = Boolean(dispatcher.excludeFromAutoSchedule);

    const nextChannels =
      row.patch.preferredChannels !== undefined
        ? row.patch.preferredChannels
        : clearOnBlank && row.presentColumns.channels
          ? []
          : currentChannels;

    const requestedTimes =
      row.patch.preferredTimeBlocks !== undefined
        ? row.patch.preferredTimeBlocks
        : clearOnBlank && row.presentColumns.timeBlocks
          ? []
          : currentTimeBlocks;

    let nextTimeBlocks = requestedTimes;
    if (row.patch.preferredTimeBlocks !== undefined) {
      const valid = validPreferredTimes({ ...dispatcher, preferredTimeBlocks: requestedTimes });
      if (valid.length !== requestedTimes.length) {
        warnings.push('Ignored times outside shift; existing times kept if none are valid');
        nextTimeBlocks = valid.length ? valid : currentTimeBlocks;
      }
    }
    warningCount += warnings.length;

    const nextMinRadio =
      row.patch.minimumRadioOnly !== undefined
        ? row.patch.minimumRadioOnly
        : clearOnBlank && row.presentColumns.minimumRadioOnly
          ? false
          : currentMinRadio;

    const nextExtraUtility =
      row.patch.wantsExtraUtility !== undefined
        ? row.patch.wantsExtraUtility
        : clearOnBlank && row.presentColumns.wantsExtraUtility
          ? false
          : currentExtraUtility;

    const nextExclude =
      row.patch.excludeFromAutoSchedule !== undefined
        ? row.patch.excludeFromAutoSchedule
        : clearOnBlank && row.presentColumns.excludeFromAutoSchedule
          ? false
          : currentExclude;

    const changedFields: Array<keyof PreferencePatch> = [];
    if (!arraysEqual(currentChannels, nextChannels)) changedFields.push('preferredChannels');
    if (!arraysEqual(currentTimeBlocks, nextTimeBlocks)) changedFields.push('preferredTimeBlocks');
    if (currentMinRadio !== nextMinRadio) changedFields.push('minimumRadioOnly');
    if (currentExtraUtility !== nextExtraUtility) changedFields.push('wantsExtraUtility');
    if (currentExclude !== nextExclude) changedFields.push('excludeFromAutoSchedule');

    matched.push({
      rowNumber: row.rowNumber,
      dispatcherIndex,
      dispatcher,
      matchedBy,
      nextValues: {
        preferredChannels: nextChannels,
        preferredTimeBlocks: nextTimeBlocks,
        minimumRadioOnly: nextMinRadio,
        wantsExtraUtility: nextExtraUtility,
        excludeFromAutoSchedule: nextExclude,
      },
      changedFields,
      warnings,
    });
  }

  return {
    matched,
    changed: matched.filter((m) => m.changedFields.length > 0),
    unmatched,
    warningCount,
  };
}

export function applyImportPreview(
  dispatchers: ExtendedDispatcher[],
  preview: ImportPreviewResult
): ExtendedDispatcher[] {
  if (preview.changed.length === 0) return dispatchers;
  const copy = [...dispatchers];
  for (const item of preview.changed) {
    const existing = copy[item.dispatcherIndex];
    if (!existing) continue;
    copy[item.dispatcherIndex] = {
      ...existing,
      preferredChannels: item.nextValues.preferredChannels,
      preferredTimeBlocks: item.nextValues.preferredTimeBlocks,
      minimumRadioOnly: item.nextValues.minimumRadioOnly,
      wantsExtraUtility: item.nextValues.wantsExtraUtility,
      excludeFromAutoSchedule: item.nextValues.excludeFromAutoSchedule,
    };
  }
  return copy;
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function serializePreferencesCsv(dispatchers: ExtendedDispatcher[]): string {
  const headers = [
    'Badge',
    'ID',
    'Name',
    'Preferred Channels',
    'Preferred Time Blocks',
    'Minimum Radio Only',
    'Extra Utility',
    'Exclude from Auto-Schedule',
  ];

  const lines = [headers.join(',')];
  for (const d of dispatchers) {
    const channels = (d.preferredChannels ?? []).filter((c) => c !== 'RELIEF').join(', ');
    const blocks = (d.preferredTimeBlocks ?? []).join(', ');
    const row = [
      d.badgeNumber !== undefined ? String(d.badgeNumber) : '',
      d.id ?? '',
      d.name ?? '',
      channels,
      blocks,
      d.minimumRadioOnly ? 'Yes' : 'No',
      d.wantsExtraUtility ? 'Yes' : 'No',
      d.excludeFromAutoSchedule ? 'Yes' : 'No',
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }

  return lines.join('\n') + '\n';
}

export function downloadPreferencesCsv(dispatchers: ExtendedDispatcher[]): void {
  const csv = serializePreferencesCsv(dispatchers);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'dispatcher-preferences.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
