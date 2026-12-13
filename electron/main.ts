import { app, BrowserWindow, ipcMain, Menu, dialog } from 'electron'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import { fillWorkbookTemplate, type WorkbookExportPayload } from './workbook'
import type { Dispatcher } from '../src/appTypes'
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
          accelerator: 'CmdOrCtrl+E',
          click: () => {
            win?.webContents.send('menu:export-workbook')
          }
        }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: () => win?.webContents.send('menu:undo') },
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
    minWidth: 820,
    minHeight: 580,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    },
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
    throw error
  }
})

ipcMain.handle('save-dispatchers', async (_: unknown, dispatchers: Dispatcher[]) => {
  try {
    const filePath = getUserDataFilePath()
    const dirPath = path.dirname(filePath)
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true })
    }
    const temporary = `${filePath}.tmp`
    fs.writeFileSync(temporary, JSON.stringify(dispatchers, null, 2))
    fs.renameSync(temporary, filePath)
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
