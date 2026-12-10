export type UpdaterStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'verifying'
  | 'downloaded'
  | 'installing'
  | 'error'

export interface UpdaterProgress {
  percent: number
  transferred: number
  total: number
  bytesPerSecond: number
}

export interface UpdateReleaseInfo {
  version: string
  releaseName: string
  releaseUrl: string
  publishedAt: string | null
  releaseNotes: string
  assetName: string | null
  assetSize: number | null
  canAutoInstall: boolean
}

export interface UpdaterState {
  status: UpdaterStatus
  currentVersion: string
  isPackaged: boolean
  platform: string
  release: UpdateReleaseInfo | null
  progress: UpdaterProgress | null
  downloadedFilePath: string | null
  error: string | null
  lastCheckedAt: string | null
}

export interface UpdaterInstallResult {
  started: boolean
  message?: string
}
