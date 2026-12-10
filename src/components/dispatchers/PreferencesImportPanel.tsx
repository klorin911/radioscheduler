import React, { useMemo, useRef, useState } from 'react';
import { ExtendedDispatcher } from '../../appTypes';
import {
  ParsedPreferencesFile,
  MatchedRowPreview,
  buildImportPreview,
  applyImportPreview,
  parsePreferencesFile,
} from '../../utils/preferencesCsv';

interface Props {
  dispatchers: ExtendedDispatcher[];
  onApply: (updated: ExtendedDispatcher[], updatedCount: number) => void;
  onDownloadTemplate: () => void;
  onClose: () => void;
}

function formatFlags(values: {
  minimumRadioOnly?: boolean;
  wantsExtraUtility?: boolean;
  excludeFromAutoSchedule?: boolean;
}): string {
  const active: string[] = [];
  if (values.minimumRadioOnly) active.push('Min radio');
  if (values.wantsExtraUtility) active.push('Extra UT');
  if (values.excludeFromAutoSchedule) active.push('Excluded');
  return active.length > 0 ? active.join(', ') : '—';
}

function formatList(items: string[] | undefined): string {
  const cleaned = (items ?? []).filter((c) => c !== 'RELIEF');
  return cleaned.length > 0 ? cleaned.join(', ') : '—';
}

const PreferencesImportPanel: React.FC<Props> = ({
  dispatchers,
  onApply,
  onDownloadTemplate,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [parsed, setParsed] = useState<ParsedPreferencesFile | null>(null);
  const [clearOnBlank, setClearOnBlank] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isReading, setIsReading] = useState(false);

  const preview = useMemo(() => {
    if (!parsed || parsed.error) return null;
    return buildImportPreview(parsed, dispatchers, clearOnBlank);
  }, [parsed, dispatchers, clearOnBlank]);

  const handleFile = async (file: File | undefined | null) => {
    if (!file) return;
    setIsReading(true);
    try {
      const result = await parsePreferencesFile(file);
      setParsed(result);
    } finally {
      setIsReading(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    void handleFile(file);
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    void handleFile(file);
  };

  const handleApply = () => {
    if (!preview || preview.changed.length === 0) return;
    const updated = applyImportPreview(dispatchers, preview);
    onApply(updated, preview.changed.length);
  };

  const renderDiffValue = (item: MatchedRowPreview, field: 'preferredChannels' | 'preferredTimeBlocks') => {
    const isChanged = item.changedFields.includes(field);
    const before = formatList(item.dispatcher[field]);
    const after = formatList(item.nextValues[field]);
    if (!isChanged) return <span className="import-cell-muted">{after}</span>;
    return (
      <span className="import-cell-changed" title={`Was: ${before}`}>
        {after}
      </span>
    );
  };

  const renderFlagsDiff = (item: MatchedRowPreview) => {
    const isChanged =
      item.changedFields.includes('minimumRadioOnly') ||
      item.changedFields.includes('wantsExtraUtility') ||
      item.changedFields.includes('excludeFromAutoSchedule');
    const before = formatFlags(item.dispatcher);
    const after = formatFlags(item.nextValues);
    if (!isChanged) return <span className="import-cell-muted">{after}</span>;
    return (
      <span className="import-cell-changed" title={`Was: ${before}`}>
        {after}
      </span>
    );
  };

  return (
    <div className="import-panel">
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,.tsv,.xlsx"
        onChange={handleFileChange}
        style={{ display: 'none' }}
      />

      {!parsed && (
        <div
          className={`import-dropzone${isDragging ? ' dragging' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
        >
          <div className="import-dropzone-text">
            <span className="import-dropzone-title">
              {isReading ? 'Reading spreadsheet…' : 'Drop a CSV or Excel (.xlsx) spreadsheet here'}
            </span>
            <span className="import-dropzone-hint">
              Matches dispatchers by Badge, ID, or Name. Accepts compact columns or ranked channel/time grids.
            </span>
          </div>
          <div className="import-dropzone-actions">
            <button
              type="button"
              className="btn-ghost"
              onClick={onDownloadTemplate}
            >
              Download template CSV
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => fileInputRef.current?.click()}
              disabled={isReading}
            >
              Choose file
            </button>
            <button type="button" className="btn-ghost" onClick={onClose}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {parsed && parsed.error && (
        <div className="import-error-bar">
          <div className="import-error-text">
            <strong>{parsed.fileName}</strong>: {parsed.error}
          </div>
          <div className="import-header-actions">
            <button
              type="button"
              className="btn-ghost"
              onClick={() => fileInputRef.current?.click()}
            >
              Choose another file
            </button>
            <button type="button" className="btn-ghost" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      )}

      {parsed && !parsed.error && preview && (
        <div className="import-preview">
          <div className="import-preview-header">
            <div className="import-preview-summary">
              <span className="import-file-name">{parsed.fileName}</span>
              <span className="import-summary-stats">
                {preview.matched.length} matched · {preview.changed.length} with changes
                {preview.unmatched.length > 0 ? ` · ${preview.unmatched.length} unmatched` : ''}
                {preview.warningCount > 0 ? ` · ${preview.warningCount} warnings` : ''}
              </span>
            </div>

            <div className="import-header-actions">
              <label className="checkbox-row import-blank-toggle">
                <input
                  type="checkbox"
                  checked={clearOnBlank}
                  onChange={(e) => setClearOnBlank(e.target.checked)}
                />
                <span>Clear existing preferences for blank cells</span>
              </label>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => fileInputRef.current?.click()}
              >
                Replace file
              </button>
              <button type="button" className="btn-ghost" onClick={onClose}>
                Cancel
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={handleApply}
                disabled={preview.changed.length === 0}
              >
                {preview.changed.length === 0
                  ? 'No changes'
                  : `Apply to ${preview.changed.length} dispatcher${preview.changed.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </div>

          {preview.changed.length > 0 && (
            <div className="import-table-wrap">
              <div className="import-table-header" aria-hidden="true">
                <span>ID</span>
                <span>Name</span>
                <span>Preferred channels</span>
                <span>Preferred time blocks</span>
                <span>Options</span>
              </div>
              <div className="import-table-body">
                {preview.changed.map((item) => (
                  <div key={`${item.rowNumber}-${item.dispatcher.id}`} className="import-table-row">
                    <span className="roster-col-id">{item.dispatcher.id}</span>
                    <span className="roster-col-name">{item.dispatcher.name}</span>
                    <span className="import-col-cell">{renderDiffValue(item, 'preferredChannels')}</span>
                    <span className="import-col-cell">{renderDiffValue(item, 'preferredTimeBlocks')}</span>
                    <span className="import-col-cell">{renderFlagsDiff(item)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {preview.changed.length === 0 && (
            <div className="import-empty-note">
              All matched dispatchers already have these preferences.
            </div>
          )}

          {preview.unmatched.length > 0 && (
            <div className="import-notes">
              <div className="import-notes-title">
                Unmatched rows ({preview.unmatched.length}) — skipped
              </div>
              <div className="import-notes-list">
                {preview.unmatched.map((u) => (
                  <span key={`${u.rowNumber}-${u.identifier}`} className="import-note-item">
                    Row {u.rowNumber}: {u.identifier}
                  </span>
                ))}
              </div>
            </div>
          )}

          {preview.warningCount > 0 && (
            <div className="import-notes">
              <div className="import-notes-title">Warnings ({preview.warningCount})</div>
              <div className="import-notes-list">
                {preview.matched.flatMap((m) =>
                  m.warnings.map((w, idx) => (
                    <span key={`${m.rowNumber}-${idx}`} className="import-note-item">
                      Row {m.rowNumber} ({m.dispatcher.id}): {w}
                    </span>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default PreferencesImportPanel;
