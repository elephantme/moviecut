export type MediaKind = 'video' | 'audio' | 'image'
export type Aspect = '16:9' | '9:16' | '1:1' | '4:3'

export interface Asset {
  id: string
  name: string
  kind: MediaKind
  duration: number
  width: number
  height: number
  hasAudio: boolean
  url: string
  thumbnail?: string
  waveform?: number[]
  waveformDuration?: number
  missing?: boolean
  previewUnavailable?: boolean
}

export interface Clip {
  id: string
  assetId: string
  sourceIn: number
  sourceOut: number
  speed: number
  volume: number
  scale: number
  rotation: number
}

export interface Music {
  assetId: string
  sourceIn: number
  volume: number
}

export interface Title {
  id: string
  text: string
  start: number
  end: number
  size: number
  color: string
  position: 'top' | 'center' | 'bottom'
}

export interface Project {
  version: 1
  name: string
  aspect: Aspect
  assets: Asset[]
  clips: Clip[]
  music: Music | null
  titles: Title[]
}

export interface ExportSettings {
  height: 480 | 720 | 1080
  fps: 24 | 30 | 60
  quality: 'standard' | 'high'
}

export interface ExportRequest {
  project: Project
  settings: ExportSettings
  titleImages: Record<string, string>
}

export interface DesktopBridge {
  loadDraft(): Promise<Project>
  newProject(): Promise<Project>
  openProject(): Promise<Project | null>
  saveProject(project: Project): Promise<string | null>
  saveDraft(project: Project): Promise<void>
  importMedia(): Promise<{ assets: Asset[]; errors: string[] }>
  importPaths(paths: string[]): Promise<{ assets: Asset[]; errors: string[] }>
  filePath(file: File): string
  exportVideo(request: ExportRequest): Promise<{ status: 'done'; path: string } | { status: 'canceled' }>
  cancelExport(): Promise<void>
  revealFile(path: string): Promise<void>
  onExportProgress(callback: (progress: number) => void): () => void
  platform: string
}

export const MIN_CLIP = 0.15
export const ASPECTS: Aspect[] = ['16:9', '9:16', '1:1', '4:3']
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
export const clipLength = (clip: Clip) => (clip.sourceOut - clip.sourceIn) / clip.speed
export const projectLength = (project: Project) => project.clips.reduce((sum, clip) => sum + clipLength(clip), 0)

export function emptyProject(name = '未命名项目'): Project {
  return { version: 1, name, aspect: '16:9', assets: [], clips: [], music: null, titles: [] }
}

export function makeClip(asset: Asset, id: string): Clip {
  return { id, assetId: asset.id, sourceIn: 0, sourceOut: Math.min(asset.duration, asset.kind === 'image' ? 5 : Infinity), speed: 1, volume: 100, scale: 100, rotation: 0 }
}

export function positions(clips: Clip[]) {
  let start = 0
  return clips.map(clip => {
    const entry = { clip, start, end: start + clipLength(clip) }
    start = entry.end
    return entry
  })
}

export function outputSize(aspect: Aspect, height: number) {
  const [widthRatio, heightRatio] = aspect.split(':').map(Number)
  const longSide = Math.round(height * 16 / 9 / 2) * 2
  return widthRatio < heightRatio
    ? { width: height, height: Math.round(height * heightRatio / widthRatio / 2) * 2 }
    : { width: Math.min(longSide, Math.round(height * widthRatio / heightRatio / 2) * 2), height }
}

export function formatClock(value: number, frames = false) {
  const ticks = Math.floor(Math.max(0, value) * 30 + 0.00001)
  const seconds = Math.floor(ticks / 30)
  const fields = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
  if (frames) fields.push(ticks % 30)
  return fields.slice(frames || fields[0] ? 0 : 1).map(field => String(field).padStart(2, '0')).join(':')
}
