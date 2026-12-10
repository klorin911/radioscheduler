import { useEffect } from 'react';
import type { UpdaterState } from '../updaterTypes';

interface UpdateModalProps {
  open: boolean;
  state: UpdaterState | null;
  installNotice: string | null;
  onClose: () => void;
  onCheck: () => void;
  onDownload: () => void;
  onCancelDownload: () => void;
  onInstall: () => void;
  onOpenReleasePage: (url?: string) => void;
}

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value >= 100 || unitIndex === 0 ? Math.round(value) : value.toFixed(1)} ${units[unitIndex]}`;
}

function formatDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export default function UpdateModal({
  open,
  state,
  installNotice,
  onClose,
  onCheck,
  onDownload,
  onCancelDownload,
  onInstall,
  onOpenReleasePage,
}: UpdateModalProps) {
  const isInstalling = state?.status === 'installing';

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isInstalling) {
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, isInstalling, onClose]);

  if (!open) return null;

  const status = state?.status ?? 'idle';
  const release = state?.release ?? null;
  const progress = state?.progress ?? null;
  const publishedDate = formatDate(release?.publishedAt);
  const canDownload = Boolean(release?.assetName);

  return (
    <div
      className="export-dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isInstalling) {
          onClose();
        }
      }}
    >
      <div
        className="export-dialog update-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-dialog-title"
      >
        <div className="export-dialog-header">
          <h2 id="update-dialog-title">Software Update</h2>
          <button
            aria-label="Close"
            className="export-dialog-close"
            disabled={isInstalling}
            type="button"
            onClick={onClose}
          >
            &times;
          </button>
        </div>

        <div className="update-meta-list">
          <div className="update-meta-row">
            <span className="update-meta-label">Installed version</span>
            <span className="update-meta-value">
              {state?.currentVersion ? `v${state.currentVersion}` : 'Unknown'}
            </span>
          </div>
          {release && (status === 'available' || status === 'downloading' || status === 'verifying' || status === 'downloaded' || status === 'installing') ? (
            <div className="update-meta-row">
              <span className="update-meta-label">Latest release</span>
              <span className="update-meta-value">
                v{release.version}
                {publishedDate ? ` · ${publishedDate}` : ''}
                {release.assetSize ? ` · ${formatBytes(release.assetSize)}` : ''}
              </span>
            </div>
          ) : null}
        </div>

        <div className="update-body">
          {!state ? (
            <p className="update-status-text">
              In-app updates are only available in the desktop app.
            </p>
          ) : status === 'checking' ? (
            <p className="update-status-text">Checking GitHub for the latest release…</p>
          ) : status === 'not-available' ? (
            <p className="update-status-text">
              Radio Scheduler is up to date (v{state.currentVersion}).
            </p>
          ) : status === 'idle' ? (
            <p className="update-status-text">
              Check GitHub Releases to download and install the latest version.
            </p>
          ) : status === 'available' && release ? (
            <>
              <p className="update-status-text">
                {canDownload
                  ? `Version v${release.version} is available to download and install.`
                  : `Version v${release.version} is available on GitHub, but no installer was found for this platform.`}
              </p>
              {release.releaseNotes ? (
                <div className="update-notes" aria-label="Release notes">
                  {release.releaseNotes}
                </div>
              ) : null}
            </>
          ) : status === 'downloading' ? (
            <div className="update-progress-block">
              <p className="update-status-text">
                Downloading {release?.assetName ?? 'update'}…
              </p>
              <div
                className="update-progress-track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress?.percent ?? 0}
              >
                <div
                  className="update-progress-fill"
                  style={{ width: `${Math.max(0, Math.min(100, progress?.percent ?? 0))}%` }}
                />
              </div>
              <div className="update-progress-stats">
                <span>
                  {progress?.percent ?? 0}%
                  {progress && progress.total > 0
                    ? ` (${formatBytes(progress.transferred)} / ${formatBytes(progress.total)})`
                    : progress
                      ? ` (${formatBytes(progress.transferred)})`
                      : ''}
                </span>
                {progress && progress.bytesPerSecond > 0 ? (
                  <span>{formatBytes(progress.bytesPerSecond)}/s</span>
                ) : null}
              </div>
            </div>
          ) : status === 'verifying' ? (
            <div className="update-progress-block">
              <p className="update-status-text">Verifying downloaded update…</p>
              <div className="update-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={100}>
                <div className="update-progress-fill" style={{ width: '100%' }} />
              </div>
            </div>
          ) : status === 'downloaded' ? (
            <p className="update-status-text">
              Version v{release?.version} has been downloaded and verified. Restart to install it now.
            </p>
          ) : status === 'installing' ? (
            <p className="update-status-text">
              Installing update and restarting Radio Scheduler…
            </p>
          ) : null}

          {status === 'error' && state?.error ? (
            <div className="export-dialog-error" role="alert">
              {state.error}
            </div>
          ) : null}

          {installNotice ? (
            <div className="update-notice" role="status">
              {installNotice}
            </div>
          ) : null}
        </div>

        <div className="update-dialog-footer">
          <button
            className="btn-ghost"
            type="button"
            disabled={!state}
            onClick={() => onOpenReleasePage(release?.releaseUrl)}
          >
            GitHub Releases
          </button>

          <div className="export-dialog-actions">
            {status === 'downloading' ? (
              <>
                <button className="btn-ghost" type="button" onClick={onCancelDownload}>
                  Cancel download
                </button>
                <button className="btn-secondary" type="button" onClick={onClose}>
                  Hide
                </button>
              </>
            ) : status === 'available' ? (
              <>
                <button className="btn-ghost" type="button" onClick={onClose}>
                  Later
                </button>
                {canDownload ? (
                  <button className="btn-primary" type="button" onClick={onDownload}>
                    Download update
                  </button>
                ) : (
                  <button
                    className="btn-primary"
                    type="button"
                    onClick={() => onOpenReleasePage(release?.releaseUrl)}
                  >
                    Open Releases
                  </button>
                )}
              </>
            ) : status === 'downloaded' ? (
              <>
                <button className="btn-ghost" type="button" onClick={onClose}>
                  Later
                </button>
                <button className="btn-primary" type="button" onClick={onInstall}>
                  Restart &amp; install
                </button>
              </>
            ) : status === 'checking' || status === 'verifying' || status === 'installing' ? (
              <button className="btn-ghost" type="button" disabled={isInstalling} onClick={onClose}>
                Close
              </button>
            ) : (
              <>
                <button className="btn-ghost" type="button" onClick={onClose}>
                  Close
                </button>
                <button className="btn-primary" type="button" disabled={!state} onClick={onCheck}>
                  {status === 'error' ? 'Try again' : 'Check for updates'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
