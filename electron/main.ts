import { app, BrowserWindow, ipcMain, Menu, dialog } from 'electron'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import type { Dispatcher } from '../src/appTypes'
import { days as exportDays, timeSlots as exportTimeSlots, columns as exportColumns, type Column, type Day, type Schedule } from '../src/constants'
import type { DailyDetailDoc } from '../src/appStorage'
import type { UpdaterState } from '../src/updaterTypes'
import { GitHubAppUpdater } from './updater'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// Ensure a stable app name so userData path is predictable
// In packaged builds electron-builder will also use productName
app.setName('Radio Scheduler')

process.env.APP_ROOT = path.join(__dirname, '..')

export const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL']
export const MAIN_DIST = path.join(process.env.APP_ROOT, 'dist-electron')
export const RENDERER_DIST = path.join(process.env.APP_ROOT, 'dist')

process.env.VITE_PUBLIC = VITE_DEV_SERVER_URL ? path.join(process.env.APP_ROOT, 'public') : RENDERER_DIST

let win: BrowserWindow | null
let currentMenu: Menu | null = null
let updateAvailable = false
let appUpdater: GitHubAppUpdater | null = null

const workbookTemplateFileName = 'Radio Week View Example.xlsm'
const workbookColumns: Record<Column, string> = {
  SW: 'B',
  CE: 'C',
  SE: 'D',
  NE: 'E',
  NW: 'F',
  MT: 'G',
  UT: 'H',
  RELIEF: 'I',
}
const dayStartRows: Record<Day, number> = {
  Monday: 6,
  Tuesday: 20,
  Wednesday: 34,
  Thursday: 48,
  Friday: 71,
  Saturday: 85,
  Sunday: 99,
}
const detailSheetPaths: Record<Day, string> = {
  Monday: 'xl/worksheets/sheet2.xml',
  Tuesday: 'xl/worksheets/sheet6.xml',
  Wednesday: 'xl/worksheets/sheet10.xml',
  Thursday: 'xl/worksheets/sheet14.xml',
  Friday: 'xl/worksheets/sheet18.xml',
  Saturday: 'xl/worksheets/sheet22.xml',
  Sunday: 'xl/worksheets/sheet26.xml',
}
const detailColumns: Column[] = ['SW', 'CE', 'SE', 'NE', 'NW', 'MT', 'UT']

type WorkbookExportPayload = {
  title: string
  schedule: Schedule
  dailyDetails?: Partial<Record<Day, DailyDetailDoc>>
}

type WorkbookExportResult = {
  success: boolean
  canceled?: boolean
  filePath?: string
  error?: string
}

function getWorkbookTemplatePath() {
  const devPath = process.env.APP_ROOT
    ? path.join(process.env.APP_ROOT, 'electron', 'resources', workbookTemplateFileName)
    : ''
  if (devPath && fs.existsSync(devPath)) return devPath
  return path.join(process.resourcesPath, workbookTemplateFileName)
}

function escapeXmlText(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function cellXml(ref: string, existingCell: string, value: string) {
  const styleMatch = existingCell.match(/\ss="[^"]*"/)
  const style = styleMatch ? styleMatch[0] : ''
  if (!value) return `<c r="${ref}"${style}/>`

  const preserveSpace = /^\s|\s$/.test(value) ? ' xml:space="preserve"' : ''
  return `<c r="${ref}"${style} t="inlineStr"><is><t${preserveSpace}>${escapeXmlText(value)}</t></is></c>`
}

function columnNumber(column: string) {
  return column.split('').reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0)
}

const CELL_PATTERN = /<c\b(?=[^>]*\br="([A-Z]+\d+)")[^>]*\/>|<c\b(?=[^>]*\br="([A-Z]+\d+)")[^>]*>[\s\S]*?<\/c>/g
const ROW_PATTERN = /<row\b(?=[^>]*\br="(\d+)")[^>]*>[\s\S]*?<\/row>/g

function applyCellUpdates(sheetXml: string, updates: Map<string, string>) {
  if (updates.size === 0) return sheetXml

  const handled = new Set<string>()
  let nextXml = sheetXml.replace(CELL_PATTERN, (match, ref1?: string, ref2?: string) => {
    const ref = ref1 || ref2
    if (!ref || !updates.has(ref)) return match
    handled.add(ref)
    return cellXml(ref, match, updates.get(ref) ?? '')
  })

  if (handled.size === updates.size) {
    return nextXml
  }

  // Group any cells that did not exist in the template by row so we insert them in a single pass
  const missingByRow = new Map<string, Array<{ ref: string; colNum: number; value: string }>>()
  updates.forEach((value, ref) => {
    if (handled.has(ref)) return
    const match = ref.match(/^([A-Z]+)(\d+)$/)
    if (!match) return
    const [, col, row] = match
    const entry = { ref, colNum: columnNumber(col), value }
    const list = missingByRow.get(row)
    if (list) list.push(entry)
    else missingByRow.set(row, [entry])
  })

  if (missingByRow.size === 0) {
    return nextXml
  }

  nextXml = nextXml.replace(ROW_PATTERN, (rowXml, rowNum: string) => {
    const missing = missingByRow.get(rowNum)
    if (!missing) return rowXml

    missing.sort((a, b) => a.colNum - b.colNum)
    const fallbackCell = rowXml.match(/<c\b[^>]*\/>|<c\b[^>]*>[\s\S]*?<\/c>/)?.[0] ?? '<c r="A1"/>'
    const existingCells = [...rowXml.matchAll(CELL_PATTERN)]

    let result = ''
    let cursor = 0
    let missingIdx = 0

    for (const existing of existingCells) {
      const existingRef = existing[1] || existing[2]
      const existingColMatch = existingRef.match(/^([A-Z]+)/)
      const existingColNum = existingColMatch ? columnNumber(existingColMatch[1]) : Number.POSITIVE_INFINITY
      const matchIndex = existing.index ?? 0

      let prefix = ''
      while (missingIdx < missing.length && missing[missingIdx].colNum < existingColNum) {
        const item = missing[missingIdx++]
        prefix += cellXml(item.ref, fallbackCell.replace(/\br="[^"]*"/, `r="${item.ref}"`), item.value)
      }

      if (prefix) {
        result += rowXml.slice(cursor, matchIndex) + prefix
        cursor = matchIndex
      }
    }

    if (missingIdx < missing.length) {
      const closeIdx = rowXml.lastIndexOf('</row>')
      if (closeIdx !== -1) {
        let suffix = ''
        while (missingIdx < missing.length) {
          const item = missing[missingIdx++]
          suffix += cellXml(item.ref, fallbackCell.replace(/\br="[^"]*"/, `r="${item.ref}"`), item.value)
        }
        result += rowXml.slice(cursor, closeIdx) + suffix + rowXml.slice(closeIdx)
        return result
      }
    }

    return result + rowXml.slice(cursor)
  })

  return nextXml
}

function queueRange(
  updates: Map<string, string>,
  startColumnCode: number,
  startRow: number,
  rowCount: number,
  columnCount: number,
  getValue: (rowIndex: number, columnIndex: number) => string
) {
  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    for (let columnIndex = 0; columnIndex < columnCount; columnIndex += 1) {
      const ref = `${String.fromCharCode(startColumnCode + columnIndex)}${startRow + rowIndex}`
      updates.set(ref, getValue(rowIndex, columnIndex) ?? '')
    }
  }
}

function scheduleDetailDoc(day: Day, schedule: Schedule): DailyDetailDoc {
  return {
    grid: {
      headers: [day, ...detailColumns],
      rows: exportTimeSlots.map((slot) => [
        slot,
        ...detailColumns.map((column) => schedule?.[day]?.[slot]?.[column] ?? ''),
      ]),
    },
    rosters: { headers: ['A SHIFT', 'B SHIFT', 'C SHIFT', 'E SHIFT', 'F SHIFT'], rows: [] },
    stabilizer: {
      headers: ['STABILIZER', '', ''],
      rows: ['0730', '0930', '1130', '1330', '1530', '1730', '1930', '2130', '2330', '0130'].map((time) => [time, '', '']),
    },
    relief: {
      headers: ['RELIEF', ''],
      rows: ['1530', '1730', '1930', '2130', '2330', '0130'].map((time) => [time, '']),
    },
    teletype: {
      headers: ['TELETYPE', ''],
      rows: ['0130-0330', '0330-0530', '0530-0730'].map((time) => [time, '']),
    },
  }
}

function fillDetailSheet(sheetXml: string, day: Day, detail: DailyDetailDoc) {
  const updates = new Map<string, string>()
  const gridHeaders = detail.grid?.headers?.length ? detail.grid.headers : [day, ...detailColumns]
  queueRange(updates, 65, 1, 1, 8, (_row, columnIndex) => gridHeaders[columnIndex] ?? '')
  queueRange(updates, 65, 2, 12, 8, (rowIndex, columnIndex) => {
    if (columnIndex === 0) return detail.grid?.rows?.[rowIndex]?.[0] ?? exportTimeSlots[rowIndex] ?? ''
    return detail.grid?.rows?.[rowIndex]?.[columnIndex] ?? ''
  })

  queueRange(updates, 65, 14, 1, 5, (_row, columnIndex) => detail.rosters?.headers?.[columnIndex] ?? '')
  queueRange(updates, 65, 15, 39, 5, (rowIndex, columnIndex) => (
    detail.rosters?.rows?.[rowIndex]?.[columnIndex] ?? ''
  ))

  updates.set('G18', detail.stabilizer?.headers?.[0] || 'STABILIZER')
  updates.set('H18', '')
  queueRange(updates, 70, 19, 10, 3, (rowIndex, columnIndex) => (
    detail.stabilizer?.rows?.[rowIndex]?.[columnIndex] ?? ''
  ))

  updates.set('G29', detail.relief?.headers?.[0] || 'RELIEF')
  updates.set('H29', '')
  queueRange(updates, 71, 30, 6, 2, (rowIndex, columnIndex) => (
    detail.relief?.rows?.[rowIndex]?.[columnIndex] ?? ''
  ))

  updates.set('G37', detail.teletype?.headers?.[0] || 'TELETYPE')
  updates.set('H37', '')
  queueRange(updates, 71, 38, 3, 2, (rowIndex, columnIndex) => (
    detail.teletype?.rows?.[rowIndex]?.[columnIndex] ?? ''
  ))

  return applyCellUpdates(sheetXml, updates)
}

function fillWorkbookTemplate(templatePath: string, payload: WorkbookExportPayload) {
  const workbookBytes = fs.readFileSync(templatePath)
  const workbook = unzipSync(new Uint8Array(workbookBytes))
  const masterSheetPath = 'xl/worksheets/sheet1.xml'
  const masterSheet = workbook[masterSheetPath]
  if (!masterSheet) {
    throw new Error(`Template is missing ${masterSheetPath}`)
  }
  if (!workbook['xl/vbaProject.bin']) {
    throw new Error('Template is missing xl/vbaProject.bin')
  }

  const masterUpdates = new Map<string, string>()
  masterUpdates.set('D4', payload.title.trim())

  exportDays.forEach((day) => {
    const startRow = dayStartRows[day]
    exportTimeSlots.forEach((slot, slotIndex) => {
      const rowNumber = startRow + slotIndex
      exportColumns.forEach((column) => {
        const ref = `${workbookColumns[column]}${rowNumber}`
        masterUpdates.set(ref, payload.schedule?.[day]?.[slot]?.[column] ?? '')
      })
    })
  })

  workbook[masterSheetPath] = strToU8(applyCellUpdates(strFromU8(masterSheet), masterUpdates))

  exportDays.forEach((day) => {
    const sheetPath = detailSheetPaths[day]
    const detailSheet = workbook[sheetPath]
    if (!detailSheet) {
      throw new Error(`Template is missing ${sheetPath}`)
    }
    const detail = payload.dailyDetails?.[day] ?? scheduleDetailDoc(day, payload.schedule)
    workbook[sheetPath] = strToU8(fillDetailSheet(strFromU8(detailSheet), day, detail))
  })

  return zipSync(workbook, { level: 6 })
}

function safeWorkbookFileName(title: string) {
  const normalizedTitle = title.trim() || 'Radio Schedule'
  const withoutControlChars = Array.from(normalizedTitle)
    .filter((ch) => ch.charCodeAt(0) >= 32)
    .join('')
  const cleaned = withoutControlChars.replace(/[<>:"/\\|?*]/g, '').replace(/\s+/g, '-')
  return `${cleaned || 'Radio-Schedule'}.xlsm`
}

function updateMenu() {
  createMenu()
}

function createMenu() {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'Radio Scheduler',
      submenu: [
        {
          label: 'About Radio Scheduler',
          role: 'about'
        },
        { type: 'separator' },
        {
          label: 'Check for Updates…',
          click: () => {
            openUpdaterDialogAndCheck()
          }
        },
        {
          label: 'Install Update',
          enabled: updateAvailable,
          click: () => {
            void appUpdater?.installUpdate()
          }
        },
        { type: 'separator' },
        {
          label: 'Hide Radio Scheduler',
          accelerator: 'Command+H',
          role: 'hide'
        },
        {
          label: 'Hide Others',
          accelerator: 'Command+Shift+H',
          role: 'hideOthers'
        },
        {
          label: 'Show All',
          role: 'unhide'
        },
        { type: 'separator' },
        {
          label: 'Quit',
          accelerator: 'Command+Q',
          click: () => {
            app.quit()
          }
        }
      ]
    },
    {
      label: 'File',
      submenu: [
        {
          label: 'Export',
          accelerator: 'Command+E',
          click: () => {
            win?.webContents.send('menu:export-workbook')
          }
        }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', role: 'undo' },
        { label: 'Redo', accelerator: 'Shift+CmdOrCtrl+Z', role: 'redo' },
        { type: 'separator' },
        { label: 'Cut', accelerator: 'CmdOrCtrl+X', role: 'cut' },
        { label: 'Copy', accelerator: 'CmdOrCtrl+C', role: 'copy' },
        { label: 'Paste', accelerator: 'CmdOrCtrl+V', role: 'paste' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { label: 'Reload', accelerator: 'CmdOrCtrl+R', role: 'reload' },
        { label: 'Force Reload', accelerator: 'CmdOrCtrl+Shift+R', role: 'forceReload' },
        { label: 'Toggle Developer Tools', accelerator: 'F12', role: 'toggleDevTools' },
        { type: 'separator' },
        { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', role: 'resetZoom' },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+Plus', role: 'zoomIn' },
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', role: 'zoomOut' },
        { type: 'separator' },
        { label: 'Toggle Fullscreen', accelerator: 'Ctrl+Command+F', role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Window',
      submenu: [
        { label: 'Minimize', accelerator: 'CmdOrCtrl+M', role: 'minimize' },
        { label: 'Close', accelerator: 'CmdOrCtrl+W', role: 'close' }
      ]
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'Check for Updates…',
          click: () => {
            openUpdaterDialogAndCheck()
          }
        },
        {
          label: 'Install Update',
          enabled: updateAvailable,
          click: () => {
            void appUpdater?.installUpdate()
          }
        },
        { type: 'separator' },
        {
          label: 'About',
          click: () => {
            win?.webContents.send('menu:about')
          }
        }
      ]
    }
  ]

  currentMenu = Menu.buildFromTemplate(template)
  Menu.setApplicationMenu(currentMenu)
}

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    },
  })

  win.webContents.on('did-finish-load', () => {
    win?.webContents.send('main-process-message', (new Date).toLocaleString())
  })

  if (VITE_DEV_SERVER_URL) {
    win.loadURL(VITE_DEV_SERVER_URL)
  } else {
    win.loadFile(path.join(RENDERER_DIST, 'index.html'))
  }
}

function openUpdaterDialogAndCheck() {
  win?.webContents.send('updater:open-dialog')
  if (appUpdater) {
    const status = appUpdater.getState().status
    if (status !== 'downloading' && status !== 'verifying' && status !== 'installing' && status !== 'downloaded') {
      void appUpdater.checkForUpdates({ silent: false })
    }
  }
}

function setupAutoUpdater() {
  const sendState = (state: UpdaterState) => {
    const nextReady = state.status === 'downloaded'
    if (nextReady !== updateAvailable) {
      updateAvailable = nextReady
      updateMenu()
    }
    try {
      win?.webContents.send('updater:state', state)
    } catch {
      // noop: window may be closed between events
    }
  }

  appUpdater = new GitHubAppUpdater(sendState)

  ipcMain.handle('updater:get-state', () => {
    return appUpdater?.getState() ?? null
  })

  ipcMain.handle('updater:check', async () => {
    if (!appUpdater) return null
    return await appUpdater.checkForUpdates({ silent: false })
  })

  ipcMain.handle('updater:download', async () => {
    if (!appUpdater) return null
    return await appUpdater.downloadUpdate()
  })

  ipcMain.handle('updater:cancel-download', () => {
    return appUpdater?.cancelDownload() ?? null
  })

  ipcMain.handle('updater:install', async () => {
    if (!appUpdater) {
      return { started: false, message: 'Updater is not initialized.' }
    }
    return await appUpdater.installUpdate()
  })

  ipcMain.handle('updater:open-release-page', async (_: unknown, url?: string) => {
    if (!appUpdater) return false
    return await appUpdater.openReleasePage(url)
  })

  // Menu IPC handlers
  ipcMain.on('menu:export-workbook', () => {
    win?.webContents.send('menu:export-workbook')
  })
}

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
    win = null
  }
})

app.on('activate', () => {
  // On OS X it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow()
  }
})

// IPC handlers for dispatcher file operations
// Use per-user data directory for read/write in packaged apps
const getUserDataFilePath = () => {
  const userDataPath = app.getPath('userData')
  return path.join(userDataPath, 'dispatchers.json')
}

// Resolve a bundled default file path to seed user data on first run
// In dev: project root dispatchers.json
// In prod: process.resourcesPath/dispatchers.json (from electron-builder extraResources)
const getBundledDefaultFilePath = () => {
  const devRoot = process.env.APP_ROOT ? path.join(process.env.APP_ROOT, 'dispatchers.json') : ''
  if (devRoot && fs.existsSync(devRoot)) return devRoot
  return path.join(process.resourcesPath, 'dispatchers.json')
}

// Helper to ensure file exists
function ensureDispatchersFileExists() {
  const filePath = getUserDataFilePath()
  if (!fs.existsSync(filePath)) {
    const dirPath = path.dirname(filePath)
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true })
    }
    const seedPath = getBundledDefaultFilePath()
    if (fs.existsSync(seedPath)) {
      console.log('Seeding dispatchers.json from:', seedPath)
      fs.copyFileSync(seedPath, filePath)
    } else {
      console.log('Creating new dispatchers.json file with empty array at:', filePath)
      fs.writeFileSync(filePath, JSON.stringify([]))
    }
  }
}

ipcMain.handle('get-dispatchers', async () => {
  try {
    ensureDispatchersFileExists()
    const filePath = getUserDataFilePath()
    const data = fs.readFileSync(filePath, 'utf-8')
    return JSON.parse(data)
  } catch (error) {
    console.error('Error loading dispatchers:', error)
    return []
  }
})

ipcMain.handle('save-dispatchers', async (_: unknown, dispatchers: Dispatcher[]) => {
  try {
    const filePath = getUserDataFilePath()
    const dirPath = path.dirname(filePath)
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true })
    }
    fs.writeFileSync(filePath, JSON.stringify(dispatchers, null, 2))
    return true
  } catch (error) {
    console.error('Error saving dispatchers:', error)
    return false
  }
})

ipcMain.handle('export-week-workbook', async (_: unknown, payload: WorkbookExportPayload): Promise<WorkbookExportResult> => {
  try {
    if (!payload?.schedule) {
      throw new Error('No schedule was provided for export')
    }

    const templatePath = getWorkbookTemplatePath()
    if (!fs.existsSync(templatePath)) {
      throw new Error(`Workbook template was not found at ${templatePath}`)
    }

    const saveDialogOptions = {
      title: 'Export Radio Schedule',
      defaultPath: path.join(app.getPath('documents'), safeWorkbookFileName(payload.title)),
      filters: [
        { name: 'Excel Macro-Enabled Workbook', extensions: ['xlsm'] },
      ],
    }
    const result = win
      ? await dialog.showSaveDialog(win, saveDialogOptions)
      : await dialog.showSaveDialog(saveDialogOptions)

    if (result.canceled || !result.filePath) {
      return { success: false, canceled: true }
    }

    const outputPath = result.filePath.toLowerCase().endsWith('.xlsm')
      ? result.filePath
      : `${result.filePath}.xlsm`
    const exportedWorkbook = fillWorkbookTemplate(templatePath, payload)
    fs.writeFileSync(outputPath, exportedWorkbook)

    return { success: true, filePath: outputPath }
  } catch (error) {
    console.error('Error exporting week workbook:', error)
    return { success: false, error: error instanceof Error ? error.message : String(error) }
  }
})

app.whenReady().then(() => {
  createMenu()
  createWindow()
  setupAutoUpdater()
  // Quietly check for updates after startup in packaged builds
  if (app.isPackaged) {
    setTimeout(() => {
      void appUpdater?.checkForUpdates({ silent: true })
    }, 3000)
  }
})
