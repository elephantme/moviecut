import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ASPECTS, clamp, emptyProject, makeClip, positions, projectLength, type Asset, type ExportRequest, type Project } from '../shared/project'
import { renderVideo } from './export'
import { fileExtensions, MediaLibrary } from './media'

const mediaScheme = 'moviecut-media'
protocol.registerSchemesAsPrivileged([{ scheme: mediaScheme, privileges: { standard: true, secure: true, stream: true } }])
const renderer = join(__dirname, '../renderer/index.html')
const rendererUrl = pathToFileURL(renderer).href
const appIcon = join(dirname(renderer), 'moviecut-icon.png')
const demoDir = join(dirname(renderer), 'demo')
const demoFiles = ['01_Coastal Drive.mp4', '02_Pacific Swell.mp4', '03_Last Light.mp4', 'Pacific Ambience.m4a']
if (process.env.MOVIECUT_DATA_DIR) app.setPath('userData', resolve(process.env.MOVIECUT_DATA_DIR))

let window: BrowserWindow | null = null
let library: MediaLibrary
let activeExport: AbortController | null = null
let draftWrites: Promise<void> = Promise.resolve()
let lastExport: string | null = null
const assetId = /^[a-zA-Z0-9_-]{1,100}$/

type StoredAsset = Omit<Asset, 'url' | 'thumbnail'> & { path?: string; demo?: string }
type StoredProject = Omit<Project, 'assets'> & { assets: StoredAsset[] }

function createWindow() {
  window = new BrowserWindow({
    width: 1440, height: 940, minWidth: 980, minHeight: 690,
    title: 'MovieCut', icon: appIcon, backgroundColor: '#15161b', titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: { preload: join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  window.webContents.on('will-attach-webview', event => event.preventDefault())
  window.on('closed', () => { window = null })
  void window.loadFile(renderer)
}

const number = (value: unknown, fallback: number, min: number, max: number) => typeof value === 'number' && Number.isFinite(value) ? clamp(value, min, max) : fallback

function cleanProject(project: Project, assets: Asset[]): Project {
  if (!project || project.version !== 1 || !Array.isArray(project.clips)) throw new Error('无效的 MovieCut 项目文件')
  const lookup = new Map(assets.map(asset => [asset.id, asset]))
  const seenIds = new Set<string>()
  const unique = (id: string) => {
    const value = assetId.test(id) && !seenIds.has(id) ? id : randomUUID()
    seenIds.add(value)
    return value
  }
  const clips = project.clips.flatMap(clip => {
    const asset = clip && lookup.get(clip.assetId)
    if (!asset || asset.kind === 'audio') return []
    const sourceIn = number(clip.sourceIn, 0, 0, asset.duration)
    const sourceOut = number(clip.sourceOut, asset.duration, sourceIn, asset.duration)
    if (sourceOut - sourceIn < 0.005) return []
    return [{ id: unique(clip.id ?? ''), assetId: asset.id, sourceIn, sourceOut, speed: number(clip.speed, 1, 0.25, 4), volume: number(clip.volume, 100, 0, 100), scale: number(clip.scale, 100, 25, 200), rotation: [0, 90, 180, 270].includes(clip.rotation) ? clip.rotation : 0 }]
  })
  const duration = positions(clips).at(-1)?.end ?? 0
  const titles = Array.isArray(project.titles) ? project.titles.flatMap(title => {
    if (!title || typeof title.text !== 'string') return []
    const start = number(title.start, 0, 0, duration)
    const end = number(title.end, duration, start, duration)
    if (end <= start) return []
    return [{ id: unique(title.id ?? ''), text: title.text.slice(0, 300), start, end, size: number(title.size, 56, 20, 120), color: /^#[a-f0-9]{6}$/i.test(title.color) ? title.color : '#ffffff', position: title.position === 'top' || title.position === 'center' ? title.position : 'bottom' as const }]
  }) : []
  const musicAsset = project.music && lookup.get(project.music.assetId)
  return {
    version: 1, name: (typeof project.name === 'string' && project.name.trim().slice(0, 100)) || '未命名项目',
    aspect: ASPECTS.includes(project.aspect) ? project.aspect : '16:9', assets, clips, titles,
    music: musicAsset?.kind === 'audio' && project.music ? { assetId: musicAsset.id, sourceIn: number(project.music.sourceIn, 0, 0, Math.max(0, musicAsset.duration - 0.05)), volume: number(project.music.volume, 35, 0, 100) } : null,
  }
}

function cleanCurrent(project: Project) {
  if (!Array.isArray(project?.assets)) throw new Error('无效的项目素材')
  const assets = [...new Set(project.assets.map(asset => asset?.id))].flatMap(id => library.get(id)?.asset ?? [])
  return cleanProject(project, assets)
}

async function restore(path: string) {
  if ((await stat(path)).size > 10_000_000) throw new Error('项目文件过大')
  const stored = JSON.parse(await readFile(path, 'utf8')) as StoredProject
  if (!stored || stored.version !== 1 || !Array.isArray(stored.assets)) throw new Error('无效的 MovieCut 项目文件')
  const assets: Asset[] = []
  const seen = new Set<string>()
  for (const entry of stored.assets) {
    if (!entry || typeof entry.id !== 'string' || !assetId.test(entry.id) || seen.has(entry.id)) continue
    if (!['audio', 'video', 'image'].includes(entry.kind)) continue
    const demo = entry.demo && demoFiles.includes(entry.demo) ? entry.demo : undefined
    const file = demo ? join(demoDir, demo) : entry.path
    if (typeof file !== 'string' || !isAbsolute(file)) continue
    seen.add(entry.id)
    // A different project may reuse the same saved ID for a different file.
    const id = library.get(entry.id) && library.get(entry.id)?.path !== file ? randomUUID() : entry.id
    if (id !== entry.id) {
      stored.clips = stored.clips.map(clip => clip?.assetId === entry.id ? { ...clip, assetId: id } : clip)
      if (stored.music?.assetId === entry.id) stored.music.assetId = id
    }
    const asset = await library.register(file, id, demo).catch(() => library.registerMissing({
      id, name: basename(file), kind: entry.kind, url: '', duration: number(entry.duration, 1, 0.01, Number.MAX_SAFE_INTEGER),
      width: number(entry.width, 0, 0, 100_000), height: number(entry.height, 0, 0, 100_000), hasAudio: !!entry.hasAudio,
    }, file, demo))
    assets.push(asset)
  }
  return cleanProject(stored as Project, assets)
}

function projectData(project: Project): StoredProject {
  const clean = cleanCurrent(project)
  return { ...clean, assets: clean.assets.flatMap(({ url: _url, thumbnail: _thumbnail, ...asset }) => {
    const entry = library.get(asset.id)
    return entry ? [{ ...asset, ...(entry.demo ? { demo: entry.demo } : { path: entry.path }) }] : []
  }) }
}

async function writeProject(path: string, data: StoredProject) {
  const part = join(dirname(path), `.moviecut-${randomUUID()}.tmp`)
  try {
    await writeFile(part, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
    await rename(part, path)
  } finally {
    await rm(part, { force: true })
  }
}

async function demoProject() {
  const project = emptyProject('海岸公路')
  for (const [index, file] of demoFiles.entries()) {
    try {
      const asset = await library.register(join(demoDir, file), `demo-${index}`, file)
      project.assets.push(asset)
      if (asset.kind === 'audio') project.music = { assetId: asset.id, sourceIn: 0, volume: 35 }
      else project.clips.push(makeClip(asset, `demo-clip-${index}`))
    } catch (error) {
      console.error(error)
    }
  }
  const duration = projectLength(project)
  if (duration > 4) project.titles.push({ id: 'demo-title', text: 'PACIFIC COAST', start: duration - 3.5, end: duration, size: 76, color: '#ffffff', position: 'center' })
  return project.assets.length ? project : emptyProject()
}

function handle(channel: string, listener: (owner: BrowserWindow, ...args: any[]) => unknown) {
  ipcMain.handle(channel, (event, ...args) => {
    const owner = BrowserWindow.fromWebContents(event.sender)
    if (!owner || owner !== window || event.senderFrame?.url !== rendererUrl) throw new Error('无权执行此操作')
    return listener(owner, ...args)
  })
}

const fileName = (name: string) => name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().replace(/[. ]+$/, '') || 'MovieCut'

app.whenReady().then(async () => {
  app.dock?.setIcon(appIcon)
  const userDir = app.getPath('userData')
  await mkdir(userDir, { recursive: true })
  const draft = join(userDir, 'draft.moviecut')
  library = new MediaLibrary(join(userDir, 'media-cache'))
  protocol.handle(mediaScheme, request => library.serve(request))
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
    { label: '编辑', submenu: [{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: '窗口', submenu: [{ role: 'minimize' }, { role: 'togglefullscreen' }, { role: 'close' }] },
  ]))
  handle('project:load-draft', async () => {
    await draftWrites
    try { return await restore(draft) } catch { return demoProject() }
  })
  handle('project:new', () => emptyProject())
  handle('project:open', async owner => {
    const result = await dialog.showOpenDialog(owner, { title: '打开项目', properties: ['openFile'], filters: [{ name: 'MovieCut 项目', extensions: ['moviecut'] }] })
    return result.canceled ? null : restore(result.filePaths[0])
  })
  handle('project:save', async (owner, project: Project) => {
    const data = projectData(project)
    const result = await dialog.showSaveDialog(owner, { title: '保存项目', defaultPath: `${fileName(data.name)}.moviecut`, filters: [{ name: 'MovieCut 项目', extensions: ['moviecut'] }] })
    if (result.canceled || !result.filePath) return null
    const path = result.filePath.endsWith('.moviecut') ? result.filePath : `${result.filePath}.moviecut`
    await writeProject(path, data)
    return path
  })
  handle('project:save-draft', (_owner, project: Project) => {
    const data = projectData(project)
    const next = draftWrites.then(() => writeProject(draft, data))
    draftWrites = next.catch(error => { console.error(error) })
    return next
  })
  handle('media:import', async owner => {
    const result = await dialog.showOpenDialog(owner, { title: '导入素材', properties: ['openFile', 'multiSelections'], filters: [{ name: '视频、音频、图片', extensions: fileExtensions }] })
    return library.import(result.filePaths)
  })
  handle('media:import-paths', (_owner, paths: unknown) => library.import(Array.isArray(paths) ? paths.filter((path): path is string => typeof path === 'string' && isAbsolute(path)) : []))
  handle('export:start', async (owner, request: ExportRequest) => {
    if (activeExport) throw new Error('已有导出任务正在运行')
    const project = cleanCurrent(request.project)
    if (!project.clips.length) throw new Error('请先向时间轴添加素材')
    const controller = new AbortController()
    activeExport = controller
    try {
      const result = await dialog.showSaveDialog(owner, { title: '导出视频', defaultPath: `${fileName(project.name)}.mp4`, filters: [{ name: 'MP4 视频', extensions: ['mp4'] }] })
      if (result.canceled || !result.filePath || controller.signal.aborted) return { status: 'canceled' }
      const destination = /\.mp4$/i.test(result.filePath) ? result.filePath : `${result.filePath}.mp4`
      const realDestination = await realpath(destination).catch(() => resolve(destination))
      for (const asset of project.assets) {
        const path = library.get(asset.id)?.path
        if (path && (path === destination || await realpath(path).catch(() => '') === realDestination)) throw new Error('导出路径与原始素材相同，请选择其他位置')
      }
      await renderVideo({ ...request, project }, library, destination, controller.signal, value => {
        if (!owner.isDestroyed()) owner.webContents.send('export:progress', value)
      })
      lastExport = destination
      return { status: 'done', path: destination }
    } catch (error) {
      if (controller.signal.aborted) return { status: 'canceled' }
      console.error(error)
      const message = error instanceof Error ? error.message : ''
      throw new Error(/^[\u4e00-\u9fff]/.test(message) ? message : '导出失败，请检查素材和目标文件夹后重试')
    } finally {
      activeExport = null
    }
  })
  handle('export:cancel', () => activeExport?.abort())
  handle('export:reveal', (_owner, path: string) => { if (path === lastExport) shell.showItemInFolder(path) })
  createWindow()
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow() })
}).catch(error => {
  console.error(error)
  app.quit()
})

app.on('before-quit', () => activeExport?.abort())
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
