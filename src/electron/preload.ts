import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { DesktopBridge } from '../shared/project'

const desktop: DesktopBridge = {
  loadDraft: () => ipcRenderer.invoke('project:load-draft'),
  newProject: () => ipcRenderer.invoke('project:new'),
  openProject: () => ipcRenderer.invoke('project:open'),
  saveProject: project => ipcRenderer.invoke('project:save', project),
  saveDraft: project => ipcRenderer.invoke('project:save-draft', project),
  importMedia: () => ipcRenderer.invoke('media:import'),
  importPaths: paths => ipcRenderer.invoke('media:import-paths', paths),
  filePath: file => webUtils.getPathForFile(file),
  exportVideo: request => ipcRenderer.invoke('export:start', request),
  cancelExport: () => ipcRenderer.invoke('export:cancel'),
  revealFile: path => ipcRenderer.invoke('export:reveal', path),
  onExportProgress: callback => {
    const listener = (_event: Electron.IpcRendererEvent, progress: number) => callback(progress)
    ipcRenderer.on('export:progress', listener)
    return () => ipcRenderer.removeListener('export:progress', listener)
  },
  platform: process.platform,
}

contextBridge.exposeInMainWorld('moviecut', desktop)
