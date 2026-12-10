import { app, net, shell } from 'electron'
import { createHash } from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type {
  UpdaterInstallResult,
  UpdaterState,
  UpdateReleaseInfo,
} from '../src/updaterTypes'
import {
  compareSemver,
  extractSha512FromManifest,
  normalizeVersion,
  parseGitHubDigest,
  selectReleaseAsset,
  type GitHubReleaseAsset,
  type GitHubReleaseResponse,
} from './updaterUtils'

const execFileAsync = promisify(execFile)

const DEFAULT_OWNER = 'klorin911'
const DEFAULT_REPO = 'radioscheduler'
const REQUEST_TIMEOUT_MS = 20_000
const PROGRESS_EMIT_INTERVAL_MS = 120

interface RepoConfig {
  owner: string
  repo: string
  version: string | null
}

function readPackageConfig(): RepoConfig {
  try {
    const candidates = [
      process.env.APP_ROOT ? path.join(process.env.APP_ROOT, 'package.json') : '',
      path.join(app.getAppPath(), 'package.json'),
    ].filter(Boolean)

    for (const pkgPath of candidates) {
      if (!fs.existsSync(pkgPath)) continue
      const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as {
        version?: string
        build?: { publish?: { owner?: string; repo?: string } }
      }
      return {
        owner: parsed.build?.publish?.owner || DEFAULT_OWNER,
        repo: parsed.build?.publish?.repo || DEFAULT_REPO,
        version: typeof parsed.version === 'string' ? parsed.version : null,
      }
    }
  } catch {
    // Fall back to defaults below
  }

  return {
    owner: DEFAULT_OWNER,
    repo: DEFAULT_REPO,
    version: null,
  }
}

function resolveCurrentVersion(pkgVersion: string | null): string {
  if (app.isPackaged) {
    return app.getVersion()
  }
  return pkgVersion || app.getVersion()
}

function findRunningMacAppBundle(execPath: string): string | null {
  let current = path.resolve(execPath)
  for (let depth = 0; depth < 8; depth += 1) {
    if (current.endsWith('.app')) {
      return current
    }
    const parent = path.dirname(current)
    if (parent === current) break
    current = parent
  }
  return null
}

function findExtractedAppBundle(extractDir: string): string | null {
  const entries = fs.readdirSync(extractDir, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.isDirectory() && entry.name.endsWith('.app')) {
      const candidate = path.join(extractDir, entry.name)
      if (fs.existsSync(path.join(candidate, 'Contents', 'Info.plist'))) {
        return candidate
      }
    }
  }
  return null
}

function isWritableDir(dirPath: string): boolean {
  try {
    fs.accessSync(dirPath, fs.constants.W_OK)
    return true
  } catch {
    return false
  }
}

function formatNetworkError(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'AbortError') {
      return 'The request timed out while contacting GitHub.'
    }
    return error.message
  }
  return String(error)
}

export class GitHubAppUpdater {
  private readonly owner: string
  private readonly repo: string
  private readonly releasesBaseUrl: string
  private readonly onStateChange: (state: UpdaterState) => void

  private state: UpdaterState
  private pendingAsset: GitHubReleaseAsset | null = null
  private pendingManifestAsset: GitHubReleaseAsset | null = null
  private downloadAbortController: AbortController | null = null
  private downloadCanceled = false

  constructor(onStateChange: (state: UpdaterState) => void) {
    const config = readPackageConfig()
    this.owner = config.owner
    this.repo = config.repo
    this.releasesBaseUrl = `https://github.com/${this.owner}/${this.repo}/releases`
    this.onStateChange = onStateChange

    this.state = {
      status: 'idle',
      currentVersion: resolveCurrentVersion(config.version),
      isPackaged: app.isPackaged,
      platform: process.platform,
      release: null,
      progress: null,
      downloadedFilePath: null,
      error: null,
      lastCheckedAt: null,
    }
  }

  getState(): UpdaterState {
    return {
      ...this.state,
      release: this.state.release ? { ...this.state.release } : null,
      progress: this.state.progress ? { ...this.state.progress } : null,
    }
  }

  isReadyToInstall(): boolean {
    return (
      this.state.status === 'downloaded' &&
      this.state.downloadedFilePath !== null &&
      fs.existsSync(this.state.downloadedFilePath)
    )
  }

  private setState(patch: Partial<UpdaterState>) {
    this.state = {
      ...this.state,
      ...patch,
    }
    this.onStateChange(this.getState())
  }

  private getRequestHeaders(accept = 'application/vnd.github+json'): Record<string, string> {
    return {
      Accept: accept,
      'User-Agent': `Radio-Scheduler/${this.state.currentVersion}`,
    }
  }

  private getUpdatesRootDir(): string {
    return path.join(app.getPath('userData'), 'updates')
  }

  private cleanupOldUpdateDirs(keepVersion: string) {
    try {
      const root = this.getUpdatesRootDir()
      if (!fs.existsSync(root)) return
      const entries = fs.readdirSync(root, { withFileTypes: true })
      for (const entry of entries) {
        if (entry.isDirectory() && entry.name !== keepVersion) {
          fs.rmSync(path.join(root, entry.name), { recursive: true, force: true })
        }
      }
    } catch {
      // Best-effort cleanup
    }
  }

  async checkForUpdates(options?: { silent?: boolean }): Promise<UpdaterState> {
    const silent = options?.silent === true

    if (
      this.state.status === 'checking' ||
      this.state.status === 'downloading' ||
      this.state.status === 'verifying' ||
      this.state.status === 'installing'
    ) {
      return this.getState()
    }

    const previousState = this.getState()
    if (!silent) {
      this.setState({
        status: 'checking',
        error: null,
        progress: null,
      })
    }

    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

    try {
      const apiUrl = `https://api.github.com/repos/${this.owner}/${this.repo}/releases/latest`
      const response = await net.fetch(apiUrl, {
        headers: this.getRequestHeaders(),
        signal: controller.signal,
      })

      if (response.status === 404) {
        this.pendingAsset = null
        this.pendingManifestAsset = null
        this.setState({
          status: 'not-available',
          release: null,
          downloadedFilePath: null,
          error: null,
          lastCheckedAt: new Date().toISOString(),
        })
        return this.getState()
      }

      if (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0') {
        throw new Error('GitHub API rate limit reached. Try again later or open the Releases page.')
      }

      if (!response.ok) {
        throw new Error(`GitHub returned HTTP ${response.status} while checking for updates.`)
      }

      const data = (await response.json()) as GitHubReleaseResponse
      if (!data?.tag_name) {
        throw new Error('GitHub release response did not include a version tag.')
      }

      const latestVersion = normalizeVersion(data.tag_name)
      const assets = Array.isArray(data.assets) ? data.assets : []
      const isArm64Mac =
        process.platform === 'darwin' &&
        (process.arch === 'arm64' || Boolean(app.runningUnderARM64Translation))

      const selection = selectReleaseAsset(assets, process.platform, process.arch, { isArm64Mac })
      const releaseInfo: UpdateReleaseInfo = {
        version: latestVersion,
        releaseName: data.name?.trim() || data.tag_name,
        releaseUrl: data.html_url || `${this.releasesBaseUrl}/latest`,
        publishedAt: data.published_at || null,
        releaseNotes: data.body?.trim() || '',
        assetName: selection.asset?.name ?? null,
        assetSize: selection.asset?.size ?? null,
        canAutoInstall: selection.canAutoInstall,
      }

      const checkedAt = new Date().toISOString()
      const isNewer = compareSemver(latestVersion, this.state.currentVersion) > 0

      if (!isNewer) {
        this.pendingAsset = null
        this.pendingManifestAsset = null
        this.setState({
          status: 'not-available',
          release: releaseInfo,
          progress: null,
          downloadedFilePath: null,
          error: null,
          lastCheckedAt: checkedAt,
        })
        return this.getState()
      }

      this.pendingAsset = selection.asset
      this.pendingManifestAsset = selection.manifestAsset

      // If this exact version is already downloaded on disk, keep it ready to install
      if (
        previousState.status === 'downloaded' &&
        previousState.release?.version === latestVersion &&
        previousState.downloadedFilePath &&
        fs.existsSync(previousState.downloadedFilePath)
      ) {
        this.setState({
          status: 'downloaded',
          release: releaseInfo,
          progress: { percent: 100, transferred: selection.asset?.size ?? 0, total: selection.asset?.size ?? 0, bytesPerSecond: 0 },
          downloadedFilePath: previousState.downloadedFilePath,
          error: null,
          lastCheckedAt: checkedAt,
        })
        return this.getState()
      }

      this.setState({
        status: 'available',
        release: releaseInfo,
        progress: null,
        downloadedFilePath: null,
        error: null,
        lastCheckedAt: checkedAt,
      })
      return this.getState()
    } catch (error) {
      if (silent) {
        console.warn('Silent update check failed:', error)
        return this.getState()
      }

      this.setState({
        status: 'error',
        error: formatNetworkError(error),
        progress: null,
        lastCheckedAt: new Date().toISOString(),
      })
      return this.getState()
    } finally {
      clearTimeout(timeoutId)
    }
  }

  private async fetchExpectedSha512(manifestAsset: GitHubReleaseAsset | null, targetAssetName: string): Promise<string | null> {
    if (!manifestAsset) return null
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 10_000)
    try {
      const response = await net.fetch(manifestAsset.browser_download_url, {
        headers: this.getRequestHeaders('application/octet-stream'),
        signal: controller.signal,
      })
      if (!response.ok) return null
      const yamlText = await response.text()
      return extractSha512FromManifest(yamlText, targetAssetName)
    } catch {
      return null
    } finally {
      clearTimeout(timeoutId)
    }
  }

  async downloadUpdate(): Promise<UpdaterState> {
    if (
      this.state.status === 'downloading' ||
      this.state.status === 'verifying' ||
      this.state.status === 'installing' ||
      this.isReadyToInstall()
    ) {
      return this.getState()
    }

    if (!this.state.release || !this.pendingAsset) {
      this.setState({
        status: 'error',
        error: 'No compatible installer asset was found for this platform in the latest GitHub release.',
      })
      return this.getState()
    }

    const release = this.state.release
    const asset = this.pendingAsset
    const safeFileName = path.basename(asset.name)
    const versionDir = path.join(this.getUpdatesRootDir(), release.version)
    fs.mkdirSync(versionDir, { recursive: true })

    const finalPath = path.join(versionDir, safeFileName)
    const tempPath = `${finalPath}.part`

    const abortController = new AbortController()
    this.downloadAbortController = abortController
    this.downloadCanceled = false

    this.setState({
      status: 'downloading',
      error: null,
      downloadedFilePath: null,
      progress: {
        percent: 0,
        transferred: 0,
        total: asset.size || 0,
        bytesPerSecond: 0,
      },
    })

    let writeStream: fs.WriteStream | null = null

    try {
      const response = await net.fetch(asset.browser_download_url, {
        headers: this.getRequestHeaders('application/octet-stream'),
        signal: abortController.signal,
      })

      if (!response.ok || !response.body) {
        throw new Error(`Failed to download ${safeFileName} (HTTP ${response.status}).`)
      }

      const contentLengthHeader = response.headers.get('content-length')
      const totalBytes = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : asset.size || 0

      writeStream = fs.createWriteStream(tempPath)
      const sha256 = createHash('sha256')
      const sha512 = createHash('sha512')

      const reader = response.body.getReader()
      let transferred = 0
      const startTime = Date.now()
      let lastEmitTime = 0

      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value || value.byteLength === 0) continue

        sha256.update(value)
        sha512.update(value)
        transferred += value.byteLength

        if (!writeStream.write(value)) {
          await new Promise<void>((resolve, reject) => {
            writeStream?.once('drain', resolve)
            writeStream?.once('error', reject)
          })
        }

        const now = Date.now()
        if (now - lastEmitTime >= PROGRESS_EMIT_INTERVAL_MS) {
          lastEmitTime = now
          const elapsedSec = Math.max((now - startTime) / 1000, 0.1)
          const percent = totalBytes > 0 ? Math.min(99, Math.round((transferred / totalBytes) * 100)) : 0
          this.setState({
            progress: {
              percent,
              transferred,
              total: totalBytes,
              bytesPerSecond: Math.round(transferred / elapsedSec),
            },
          })
        }
      }

      await new Promise<void>((resolve, reject) => {
        writeStream?.once('finish', resolve)
        writeStream?.once('error', reject)
        writeStream?.end()
      })
      writeStream = null

      this.setState({
        status: 'verifying',
        progress: {
          percent: 100,
          transferred,
          total: totalBytes || transferred,
          bytesPerSecond: 0,
        },
      })

      const actualSha256Hex = sha256.digest('hex').toLowerCase()
      const actualSha512Base64 = sha512.digest('base64')

      const expectedGitHubDigest = parseGitHubDigest(asset.digest)
      if (expectedGitHubDigest && expectedGitHubDigest.hex !== actualSha256Hex) {
        throw new Error('Downloaded update failed SHA-256 verification. Please try again.')
      }

      const expectedManifestSha512 = await this.fetchExpectedSha512(this.pendingManifestAsset, safeFileName)
      if (expectedManifestSha512 && expectedManifestSha512 !== actualSha512Base64) {
        throw new Error('Downloaded update failed SHA-512 verification. Please try again.')
      }

      if (fs.existsSync(finalPath)) {
        fs.rmSync(finalPath, { force: true })
      }
      fs.renameSync(tempPath, finalPath)
      this.cleanupOldUpdateDirs(release.version)

      this.setState({
        status: 'downloaded',
        downloadedFilePath: finalPath,
        error: null,
        progress: {
          percent: 100,
          transferred,
          total: totalBytes || transferred,
          bytesPerSecond: 0,
        },
      })

      return this.getState()
    } catch (error) {
      if (writeStream) {
        try {
          writeStream.destroy()
        } catch {
          // ignore
        }
      }
      try {
        if (fs.existsSync(tempPath)) fs.rmSync(tempPath, { force: true })
      } catch {
        // ignore
      }

      if (this.downloadCanceled) {
        this.setState({
          status: 'available',
          progress: null,
          error: null,
        })
        return this.getState()
      }

      this.setState({
        status: 'error',
        progress: null,
        error: formatNetworkError(error),
      })
      return this.getState()
    } finally {
      this.downloadAbortController = null
      this.downloadCanceled = false
    }
  }

  cancelDownload(): UpdaterState {
    if (this.downloadAbortController) {
      this.downloadCanceled = true
      this.downloadAbortController.abort()
    }
    return this.getState()
  }

  async installUpdate(): Promise<UpdaterInstallResult> {
    const filePath = this.state.downloadedFilePath
    if (!this.isReadyToInstall() || !filePath) {
      return { started: false, message: 'No downloaded update is ready to install.' }
    }

    if (!app.isPackaged) {
      shell.showItemInFolder(filePath)
      return {
        started: false,
        message: 'Automatic installation only runs in the packaged app. The downloaded update has been opened in your file manager.',
      }
    }

    this.setState({ status: 'installing', error: null })

    try {
      if (process.platform === 'win32') {
        return await this.installOnWindows(filePath)
      }
      if (process.platform === 'darwin') {
        return await this.installOnMacOS(filePath)
      }
      if (process.platform === 'linux') {
        return await this.installOnLinux(filePath)
      }

      shell.showItemInFolder(filePath)
      this.setState({ status: 'downloaded' })
      return {
        started: false,
        message: 'Automatic installation is not supported on this platform. The downloaded file has been revealed.',
      }
    } catch (error) {
      const message = formatNetworkError(error)
      this.setState({
        status: 'error',
        error: `Failed to install update: ${message}`,
      })
      return { started: false, message }
    }
  }

  private async installOnWindows(installerPath: string): Promise<UpdaterInstallResult> {
    const args = ['--updated', '/S', '--force-run']

    const spawnResult = await new Promise<{ ok: boolean; code?: string; error?: Error }>((resolve) => {
      const child = spawn(installerPath, args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      })

      child.once('spawn', () => {
        child.unref()
        resolve({ ok: true })
      })

      child.once('error', (err: NodeJS.ErrnoException) => {
        resolve({ ok: false, code: err.code, error: err })
      })
    })

    if (!spawnResult.ok) {
      if (spawnResult.code === 'EACCES' || spawnResult.code === 'UNKNOWN') {
        // Installer needs UAC elevation; launch via Windows ShellExecute
        const openError = await shell.openPath(installerPath)
        if (openError) {
          throw new Error(openError)
        }
      } else {
        throw spawnResult.error ?? new Error('Unable to launch the Windows installer.')
      }
    }

    setTimeout(() => {
      app.quit()
    }, 150)

    return { started: true }
  }

  private async installOnMacOS(downloadedPath: string): Promise<UpdaterInstallResult> {
    if (downloadedPath.toLowerCase().endsWith('.dmg')) {
      const openError = await shell.openPath(downloadedPath)
      if (openError) {
        throw new Error(openError)
      }
      this.setState({ status: 'downloaded' })
      return {
        started: true,
        message: 'Opened the installer disk image. Drag Radio Scheduler to Applications to complete the update.',
      }
    }

    const runningBundle = findRunningMacAppBundle(process.execPath)
    if (!runningBundle) {
      shell.showItemInFolder(downloadedPath)
      this.setState({ status: 'downloaded' })
      return {
        started: false,
        message: 'Could not determine the installed app location. The downloaded update has been revealed in Finder.',
      }
    }

    const isTranslocatedOrReadOnly =
      runningBundle.includes('/AppTranslocation/') || runningBundle.startsWith('/Volumes/')
    const targetAppPath = isTranslocatedOrReadOnly
      ? path.join('/Applications', path.basename(runningBundle))
      : runningBundle

    const extractDir = path.join(path.dirname(downloadedPath), `extract-${Date.now()}`)
    fs.mkdirSync(extractDir, { recursive: true })

    await execFileAsync('ditto', ['-xk', downloadedPath, extractDir])

    const stagedAppPath = findExtractedAppBundle(extractDir)
    if (!stagedAppPath) {
      fs.rmSync(extractDir, { recursive: true, force: true })
      throw new Error('The downloaded archive did not contain a valid macOS application bundle.')
    }

    // Clear quarantine flag on the freshly extracted bundle so macOS does not block relaunch
    try {
      await execFileAsync('xattr', ['-dr', 'com.apple.quarantine', stagedAppPath])
    } catch {
      // Attribute may not exist; safe to ignore
    }

    const targetParentDir = path.dirname(targetAppPath)
    const canReplaceTarget =
      isWritableDir(targetParentDir) &&
      (!fs.existsSync(targetAppPath) || isWritableDir(targetAppPath))
    if (!canReplaceTarget) {
      shell.showItemInFolder(stagedAppPath)
      this.setState({ status: 'downloaded' })
      return {
        started: false,
        message: `Permission is required to update ${targetParentDir}. The updated app has been revealed in Finder — drag it into Applications to finish updating.`,
      }
    }

    const scriptPath = path.join(os.tmpdir(), `radio-scheduler-update-${Date.now()}.sh`)
    const scriptContent = [
      '#!/bin/sh',
      'set -eu',
      'OLD_PID="$1"',
      'STAGED_APP="$2"',
      'TARGET_APP="$3"',
      'EXTRACT_DIR="$4"',
      'SCRIPT_PATH="$5"',
      '',
      'i=0',
      'while kill -0 "$OLD_PID" 2>/dev/null; do',
      '  i=$((i + 1))',
      '  if [ "$i" -ge 150 ]; then',
      '    break',
      '  fi',
      '  sleep 0.2',
      'done',
      '',
      'BACKUP_APP="${TARGET_APP}.backup-$$"',
      'if [ -d "$TARGET_APP" ]; then',
      '  mv "$TARGET_APP" "$BACKUP_APP"',
      'fi',
      '',
      'if mv "$STAGED_APP" "$TARGET_APP" 2>/dev/null || ditto "$STAGED_APP" "$TARGET_APP"; then',
      '  rm -rf "$BACKUP_APP"',
      '  xattr -dr com.apple.quarantine "$TARGET_APP" 2>/dev/null || true',
      '  open -n "$TARGET_APP"',
      'else',
      '  if [ -d "$BACKUP_APP" ]; then',
      '    mv "$BACKUP_APP" "$TARGET_APP" || true',
      '  fi',
      '  exit 1',
      'fi',
      '',
      'rm -rf "$EXTRACT_DIR" "$SCRIPT_PATH" 2>/dev/null || true',
      '',
    ].join('\n')

    fs.writeFileSync(scriptPath, scriptContent, { mode: 0o700 })

    const helper = spawn(
      '/bin/sh',
      [scriptPath, String(process.pid), stagedAppPath, targetAppPath, extractDir, scriptPath],
      {
        detached: true,
        stdio: 'ignore',
      }
    )
    helper.unref()

    setTimeout(() => {
      app.quit()
    }, 150)

    return { started: true }
  }

  private async installOnLinux(downloadedPath: string): Promise<UpdaterInstallResult> {
    const currentAppImage = process.env.APPIMAGE
    if (currentAppImage && downloadedPath.toLowerCase().endsWith('.appimage') && isWritableDir(path.dirname(currentAppImage))) {
      fs.chmodSync(downloadedPath, 0o755)

      const scriptPath = path.join(os.tmpdir(), `radio-scheduler-update-${Date.now()}.sh`)
      const scriptContent = [
        '#!/bin/sh',
        'set -eu',
        'OLD_PID="$1"',
        'NEW_IMAGE="$2"',
        'TARGET_IMAGE="$3"',
        'SCRIPT_PATH="$4"',
        '',
        'i=0',
        'while kill -0 "$OLD_PID" 2>/dev/null; do',
        '  i=$((i + 1))',
        '  if [ "$i" -ge 150 ]; then',
        '    break',
        '  fi',
        '  sleep 0.2',
        'done',
        '',
        'mv -f "$NEW_IMAGE" "$TARGET_IMAGE" 2>/dev/null || cp -f "$NEW_IMAGE" "$TARGET_IMAGE"',
        'chmod +x "$TARGET_IMAGE"',
        '"$TARGET_IMAGE" >/dev/null 2>&1 &',
        'rm -f "$SCRIPT_PATH" 2>/dev/null || true',
        '',
      ].join('\n')

      fs.writeFileSync(scriptPath, scriptContent, { mode: 0o700 })
      const helper = spawn(
        '/bin/sh',
        [scriptPath, String(process.pid), downloadedPath, currentAppImage, scriptPath],
        {
          detached: true,
          stdio: 'ignore',
        }
      )
      helper.unref()

      setTimeout(() => {
        app.quit()
      }, 150)

      return { started: true }
    }

    shell.showItemInFolder(downloadedPath)
    this.setState({ status: 'downloaded' })
    return {
      started: false,
      message: 'The downloaded update has been revealed in your file manager.',
    }
  }

  async openReleasePage(url?: string): Promise<boolean> {
    const allowedPrefix = `https://github.com/${this.owner}/${this.repo}/`
    const targetUrl =
      typeof url === 'string' && url.startsWith(allowedPrefix)
        ? url
        : this.state.release?.releaseUrl?.startsWith(allowedPrefix)
          ? this.state.release.releaseUrl
          : `${this.releasesBaseUrl}/latest`

    await shell.openExternal(targetUrl)
    return true
  }
}
