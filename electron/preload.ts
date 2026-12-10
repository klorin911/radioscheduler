// Electron preload runs in a CommonJS context. Use require() at runtime,
// but keep TypeScript types via type-only imports.
/* eslint-disable @typescript-eslint/no-require-imports */
import type { IpcRendererEvent } from 'electron'
const { contextBridge, ipcRenderer } = require('electron')

type IpcListener = (event: IpcRendererEvent, ...args: unknown[]) => void

// Import types for proper typing
import type { Dispatcher } from '../src/appTypes'
import type { Day, Schedule } from '../src/constants'
import type { DailyDetailDoc } from '../src/appStorage'
import type { UpdaterInstallResult, UpdaterState } from '../src/updaterTypes'

// --------- Expose some API to the Renderer process ---------
contextBridge.exposeInMainWorld('ipcRenderer', {
  on(channel: string, listener: IpcListener) {
    return ipcRenderer.on(channel, listener)
  },
  off(channel: string, listener: IpcListener) {
    return ipcRenderer.off(channel, listener)
  },
  send(channel: string, ...args: unknown[]) {
    return ipcRenderer.send(channel, ...args)
  },
  invoke(channel: string, ...args: unknown[]) {
    return ipcRenderer.invoke(channel, ...args)
  },
})

// Expose dispatcher file operations
contextBridge.exposeInMainWorld('dispatcherAPI', {
  getDispatchers: (): Promise<Dispatcher[]> => ipcRenderer.invoke('get-dispatchers'),
  saveDispatchers: (data: Dispatcher[]): Promise<boolean> => ipcRenderer.invoke('save-dispatchers', data),
})

contextBridge.exposeInMainWorld('scheduleExportAPI', {
  exportWeekWorkbook: (payload: {
    title: string
    schedule: Schedule
    dailyDetails?: Partial<Record<Day, DailyDetailDoc>>
  }): Promise<{ success: boolean; canceled?: boolean; filePath?: string; error?: string }> =>
    ipcRenderer.invoke('export-week-workbook', payload),
})

// Keep maps of wrapped listeners so we can remove the exact same fn reference later
const updaterStateListenerMap = new Map<(state: UpdaterState) => void, IpcListener>()
const updaterOpenDialogListenerMap = new Map<() => void, IpcListener>()

// Expose updater operations
contextBridge.exposeInMainWorld('updaterAPI', {
  getState: (): Promise<UpdaterState | null> => ipcRenderer.invoke('updater:get-state'),
  check: (): Promise<UpdaterState | null> => ipcRenderer.invoke('updater:check'),
  download: (): Promise<UpdaterState | null> => ipcRenderer.invoke('updater:download'),
  cancelDownload: (): Promise<UpdaterState | null> => ipcRenderer.invoke('updater:cancel-download'),
  install: (): Promise<UpdaterInstallResult> => ipcRenderer.invoke('updater:install'),
  openReleasePage: (url?: string): Promise<boolean> => ipcRenderer.invoke('updater:open-release-page', url),
  onState: (listener: (state: UpdaterState) => void) => {
    const wrapped: IpcListener = (_e: IpcRendererEvent, ...args: unknown[]) => {
      if (args[0]) {
        listener(args[0] as UpdaterState)
      }
    }
    updaterStateListenerMap.set(listener, wrapped)
    ipcRenderer.on('updater:state', wrapped)
  },
  offState: (listener: (state: UpdaterState) => void) => {
    const wrapped = updaterStateListenerMap.get(listener)
    if (wrapped) {
      ipcRenderer.off('updater:state', wrapped)
      updaterStateListenerMap.delete(listener)
    }
  },
  onOpenDialog: (listener: () => void) => {
    const wrapped: IpcListener = () => {
      listener()
    }
    updaterOpenDialogListenerMap.set(listener, wrapped)
    ipcRenderer.on('updater:open-dialog', wrapped)
  },
  offOpenDialog: (listener: () => void) => {
    const wrapped = updaterOpenDialogListenerMap.get(listener)
    if (wrapped) {
      ipcRenderer.off('updater:open-dialog', wrapped)
      updaterOpenDialogListenerMap.delete(listener)
    }
  },
})
