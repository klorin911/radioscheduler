export interface GitHubReleaseAsset {
  name: string
  browser_download_url: string
  size: number
  digest?: string | null
}

export interface GitHubReleaseResponse {
  tag_name: string
  name?: string | null
  html_url: string
  published_at?: string | null
  body?: string | null
  draft?: boolean
  prerelease?: boolean
  assets?: GitHubReleaseAsset[]
}

export interface ParsedSemver {
  major: number
  minor: number
  patch: number
  prerelease: string[]
}

/**
 * Strip leading 'v' and parse a semantic version string (major.minor.patch[-prerelease]).
 * Returns null if the string is not a valid semver version.
 */
export function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = raw.trim().replace(/^v/i, '')
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/)
  if (!match) return null
  return {
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
    patch: Number.parseInt(match[3], 10),
    prerelease: match[4] ? match[4].split('.') : [],
  }
}

/**
 * Normalize a tag or version string (removes leading 'v').
 */
export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/i, '')
}

/**
 * Compare two semantic versions.
 * Returns 1 if a > b, -1 if a < b, 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  if (!pa || !pb) {
    return normalizeVersion(a).localeCompare(normalizeVersion(b), undefined, { numeric: true })
  }

  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1

  // Stable release is newer than prerelease of same major.minor.patch
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0
  if (pa.prerelease.length === 0) return 1
  if (pb.prerelease.length === 0) return -1

  const len = Math.max(pa.prerelease.length, pb.prerelease.length)
  for (let i = 0; i < len; i += 1) {
    const idA = pa.prerelease[i]
    const idB = pb.prerelease[i]
    if (idA === undefined) return -1
    if (idB === undefined) return 1
    if (idA === idB) continue

    const numA = /^\d+$/.test(idA) ? Number.parseInt(idA, 10) : null
    const numB = /^\d+$/.test(idB) ? Number.parseInt(idB, 10) : null
    if (numA !== null && numB !== null) {
      return numA > numB ? 1 : -1
    }
    if (numA !== null) return -1
    if (numB !== null) return 1
    return idA > idB ? 1 : -1
  }

  return 0
}

export interface AssetSelection {
  asset: GitHubReleaseAsset | null
  manifestAsset: GitHubReleaseAsset | null
  canAutoInstall: boolean
}

function isBlockmap(name: string): boolean {
  return name.toLowerCase().endsWith('.blockmap')
}

function matchesArchToken(nameLower: string, arch: string): boolean {
  if (arch === 'arm64') {
    return /(?:^|[-_.])(arm64|aarch64)(?:[-_.]|$)/.test(nameLower)
  }
  if (arch === 'x64') {
    return /(?:^|[-_.])(x64|x86_64|amd64)(?:[-_.]|$)/.test(nameLower)
  }
  if (arch === 'ia32') {
    return /(?:^|[-_.])(ia32|x86|i386)(?:[-_.]|$)/.test(nameLower)
  }
  return nameLower.includes(arch.toLowerCase())
}

function isUniversalAsset(nameLower: string): boolean {
  return /(?:^|[-_.])universal(?:[-_.]|$)/.test(nameLower)
}

function hasAnyArchToken(nameLower: string): boolean {
  return /(?:^|[-_.])(arm64|aarch64|x64|x86_64|amd64|ia32|universal)(?:[-_.]|$)/.test(nameLower)
}

function pickByArch(candidates: GitHubReleaseAsset[], targetArch: string): GitHubReleaseAsset | null {
  if (candidates.length === 0) return null

  // 1. Exact architecture match
  const exact = candidates.find((a) => matchesArchToken(a.name.toLowerCase(), targetArch))
  if (exact) return exact

  // 2. Universal build
  const universal = candidates.find((a) => isUniversalAsset(a.name.toLowerCase()))
  if (universal) return universal

  // 3. Arch-agnostic asset (no arch token in name)
  const generic = candidates.find((a) => !hasAnyArchToken(a.name.toLowerCase()))
  if (generic) return generic

  // 4. On Apple Silicon (arm64 macOS), x64 works via Rosetta if no arm64 build was published
  if (targetArch === 'arm64') {
    const x64 = candidates.find((a) => matchesArchToken(a.name.toLowerCase(), 'x64'))
    if (x64) return x64
  }

  return null
}

/**
 * Pick the best downloadable update asset and optional electron-builder manifest
 * (latest.yml / latest-mac.yml / latest-linux.yml) for the given platform and arch.
 */
export function selectReleaseAsset(
  assets: GitHubReleaseAsset[],
  platform: NodeJS.Platform,
  arch: string,
  options?: { isArm64Mac?: boolean }
): AssetSelection {
  const validAssets = assets.filter((a) => a.name && a.browser_download_url && !isBlockmap(a.name))

  if (platform === 'darwin') {
    const effectiveArch = options?.isArm64Mac ? 'arm64' : arch
    const manifestAsset = validAssets.find((a) => a.name.toLowerCase() === 'latest-mac.yml') ?? null

    const macZips = validAssets.filter((a) => {
      const lower = a.name.toLowerCase()
      return lower.endsWith('.zip') && (lower.includes('mac') || lower.includes('darwin') || !lower.includes('win'))
    })
    const bestZip = pickByArch(macZips, effectiveArch)
    if (bestZip) {
      return { asset: bestZip, manifestAsset, canAutoInstall: true }
    }

    const macDmgs = validAssets.filter((a) => a.name.toLowerCase().endsWith('.dmg'))
    const bestDmg = pickByArch(macDmgs, effectiveArch)
    if (bestDmg) {
      return { asset: bestDmg, manifestAsset, canAutoInstall: true }
    }

    return { asset: null, manifestAsset, canAutoInstall: false }
  }

  if (platform === 'win32') {
    const manifestAsset = validAssets.find((a) => a.name.toLowerCase() === 'latest.yml') ?? null
    const exes = validAssets.filter((a) => a.name.toLowerCase().endsWith('.exe'))
    const bestExe = pickByArch(exes, arch) ?? exes[0] ?? null
    return {
      asset: bestExe,
      manifestAsset,
      canAutoInstall: bestExe !== null,
    }
  }

  if (platform === 'linux') {
    const manifestAsset = validAssets.find((a) => a.name.toLowerCase() === 'latest-linux.yml') ?? null
    const appImages = validAssets.filter((a) => a.name.toLowerCase().endsWith('.appimage'))
    const bestAppImage = pickByArch(appImages, arch) ?? appImages[0] ?? null
    if (bestAppImage) {
      return { asset: bestAppImage, manifestAsset, canAutoInstall: true }
    }
    const debs = validAssets.filter((a) => a.name.toLowerCase().endsWith('.deb'))
    const bestDeb = pickByArch(debs, arch) ?? debs[0] ?? null
    return { asset: bestDeb, manifestAsset, canAutoInstall: false }
  }

  return { asset: null, manifestAsset: null, canAutoInstall: false }
}

/**
 * Extract the expected base64 sha512 digest for a given filename from an
 * electron-builder YAML manifest (latest.yml / latest-mac.yml).
 */
export function extractSha512FromManifest(yamlText: string, assetName: string): string | null {
  const lines = yamlText.split(/\r?\n/)
  const targetLower = assetName.toLowerCase()

  // First try matching within the `files:` list entries
  let currentUrl: string | null = null
  for (const rawLine of lines) {
    const line = rawLine.trim()
    const urlMatch = line.match(/^-?\s*url:\s*['"]?([^'"]+)['"]?$/)
    if (urlMatch) {
      currentUrl = urlMatch[1].trim()
      continue
    }
    const shaMatch = line.match(/^sha512:\s*['"]?([A-Za-z0-9+/=]+)['"]?$/)
    if (shaMatch && currentUrl) {
      const normalizedUrl = currentUrl.split('/').pop()?.toLowerCase() ?? ''
      if (normalizedUrl === targetLower) {
        return shaMatch[1]
      }
    }
    if (line.startsWith('path:') || line.startsWith('releaseNotes:') || line.startsWith('releaseDate:')) {
      currentUrl = null
    }
  }

  // Fallback to top-level `path:` + `sha512:` pair
  let topPath: string | null = null
  for (const rawLine of lines) {
    if (rawLine.startsWith('path:')) {
      topPath = rawLine.slice('path:'.length).trim().replace(/^['"]|['"]$/g, '')
    } else if (rawLine.startsWith('sha512:') && topPath) {
      const normalizedPath = topPath.split('/').pop()?.toLowerCase() ?? ''
      if (normalizedPath === targetLower) {
        return rawLine.slice('sha512:'.length).trim().replace(/^['"]|['"]$/g, '')
      }
    }
  }

  return null
}

/**
 * Parse a GitHub asset digest string such as "sha256:<hex>".
 */
export function parseGitHubDigest(digest?: string | null): { algorithm: 'sha256'; hex: string } | null {
  if (!digest) return null
  const match = digest.trim().match(/^sha256:([0-9a-f]{64})$/i)
  if (!match) return null
  return { algorithm: 'sha256', hex: match[1].toLowerCase() }
}
