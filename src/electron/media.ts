import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { access, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { Readable } from 'node:stream'
import type { Asset, MediaKind } from '../shared/project'
import { ffmpeg, ffprobe, run } from './process'

export const fileExtensions = ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'mts', 'm2ts', 'mpg', 'mpeg', 'mp3', 'aac', 'm4a', 'wav', 'ogg', 'flac', 'opus', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif']
const imageExtensions = new Set(['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'])
const mimeTypes: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.flac': 'audio/flac',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.bmp': 'image/bmp', '.gif': 'image/gif',
}

export interface RegisteredMedia {
  asset: Asset
  path: string
  preview: string
  thumbnail?: string
  videoIndex?: number
  audioIndex?: number
  audioStart?: number
  videoStart?: number
  demo?: string
  missing?: boolean
}

interface ProbeStream {
  index: number
  codec_name?: string
  codec_type: string
  pix_fmt?: string
  width?: number
  height?: number
  sample_aspect_ratio?: string
  duration?: string
  start_time?: string
  disposition?: { attached_pic?: number }
  tags?: { rotate?: string }
  side_data_list?: { rotation?: number }[]
}

async function cachedFile(path: string, build: (temporary: string) => Promise<unknown>) {
  if (await access(path).then(() => true, () => false)) return path
  const extension = extname(path)
  const temporary = `${path.slice(0, -extension.length)}-${randomUUID()}${extension}`
  try {
    await build(temporary)
    await rename(temporary, path)
    return path
  } finally {
    await rm(temporary, { force: true })
  }
}

export class MediaLibrary {
  private entries = new Map<string, RegisteredMedia>()

  constructor(private cacheDir: string) {}

  get(id: string) {
    return this.entries.get(id)
  }

  private async audioPeaks(input: string[], key: string, index: number, duration: number) {
    const window = Math.min(300, duration)
    const file = await cachedFile(join(this.cacheDir, `${key}.json`), async temporary => {
      const samples = `${temporary}.pcm`
      try {
        await run(ffmpeg, [...input, '-map', `0:${index}`, '-t', String(window), '-ac', '1', '-ar', '4000', '-f', 's16le', samples])
        const data = await readFile(samples)
        const buckets = new Array<number>(160).fill(0)
        for (let offset = 0; offset + 1 < data.length; offset += 2) {
          const bucket = Math.min(159, Math.floor(offset / data.length * 160))
          buckets[bucket] = Math.max(buckets[bucket], Math.abs(data.readInt16LE(offset)))
        }
        const peak = Math.max(1, ...buckets)
        await writeFile(temporary, JSON.stringify(buckets.map(value => Math.round(value / peak * 100))))
      } finally {
        await rm(samples, { force: true })
      }
    })
    return { waveform: JSON.parse(await readFile(file, 'utf8')) as number[], waveformDuration: window }
  }

  async register(path: string, id = randomUUID() as string, demo?: string) {
    const info = await stat(path)
    const ext = extname(path).slice(1).toLowerCase()
    if (!info.isFile() || !fileExtensions.includes(ext)) throw new Error('不支持的素材格式')
    const probe = JSON.parse(await run(ffprobe, ['-v', 'error', '-protocol_whitelist', 'file,pipe', '-show_format', '-show_streams', '-of', 'json', path])) as { streams: ProbeStream[]; format?: { duration?: string; start_time?: string } }
    const video = probe.streams.find(stream => stream.codec_type === 'video' && !stream.disposition?.attached_pic)
    const audio = probe.streams.find(stream => stream.codec_type === 'audio')
    if (!video && !audio) throw new Error('没有可用的音频或画面')
    const kind: MediaKind = video ? imageExtensions.has(ext) ? 'image' : 'video' : 'audio'
    const duration = kind === 'image' ? 60 : Number((video ?? audio)?.duration) || Number(probe.format?.duration)
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('无法读取素材时长')
    const rotation = Number(video?.side_data_list?.find(item => item.rotation != null)?.rotation ?? video?.tags?.rotate ?? 0)
    const [sarWidth, sarHeight] = (video?.sample_aspect_ratio || '1:1').split(':').map(Number)
    const displayWidth = Math.round((video?.width ?? 0) * (sarWidth > 0 && sarHeight > 0 ? sarWidth / sarHeight : 1))
    const displayHeight = video?.height ?? 0
    const sideways = Math.abs(rotation % 180) === 90
    const key = createHash('sha256').update(`${path}\0${info.size}\0${info.mtimeMs}`).digest('hex').slice(0, 32)
    const input = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-protocol_whitelist', 'file,pipe', '-i', path]
    await mkdir(this.cacheDir, { recursive: true })
    let thumbnail: string | undefined
    if (video) {
      const builtInThumb = join(path, '..', `${basename(path, extname(path))}.jpg`)
      thumbnail = demo && await access(builtInThumb).then(() => true, () => false)
        ? builtInThumb
        : await cachedFile(join(this.cacheDir, `${key}.jpg`), temp => run(ffmpeg, [
          ...input, '-map', `0:${video.index}`, '-frames:v', '1', '-vf', 'scale=360:240:force_original_aspect_ratio=decrease', '-q:v', '4', '-threads', '1', temp,
        ])).catch(() => undefined)
    }
    let preview = path
    let previewUnavailable = false
    const nativeVideo = ['mp4', 'm4v', 'mov'].includes(ext) && video?.codec_name === 'h264' && ['yuv420p', 'yuvj420p'].includes(video.pix_fmt ?? '') && (!audio || ['aac', 'mp3'].includes(audio.codec_name ?? ''))
    const nativeWebm = ext === 'webm' && ['vp8', 'vp9', 'av1'].includes(video?.codec_name ?? '') && (!audio || ['opus', 'vorbis'].includes(audio.codec_name ?? ''))
    const nativeAudio = ['mp3', 'm4a', 'wav', 'ogg', 'flac', 'opus'].includes(ext)
    if (kind === 'video' && !nativeVideo && !nativeWebm || kind === 'audio' && !nativeAudio) {
      const previewArgs = kind === 'video'
        ? ['-map', `0:${video?.index}`, ...(audio ? ['-map', `0:${audio.index}`] : []), '-vf', "scale='min(iw,1280)':'min(ih,1280)':force_original_aspect_ratio=decrease:force_divisible_by=2", '-c:v', 'libx264', '-preset', 'fast', '-crf', '23', '-pix_fmt', 'yuv420p', '-threads', '2', '-c:a', 'aac']
        : ['-map', `0:${audio?.index}`, '-vn', '-c:a', 'aac']
      preview = await cachedFile(join(this.cacheDir, `${key}.${kind === 'video' ? 'mp4' : 'm4a'}`), temp => run(ffmpeg, [
        ...input, ...previewArgs, '-movflags', '+faststart', temp,
      ])).catch(() => { previewUnavailable = true; return path })
    }
    const waveform = kind === 'audio' && audio ? await this.audioPeaks(input, key, audio.index, duration).catch(() => undefined) : undefined
    const asset: Asset = {
      id, name: basename(path), kind, duration, width: sideways ? displayHeight : displayWidth, height: sideways ? displayWidth : displayHeight,
      hasAudio: !!audio, url: `moviecut-media://library/${id}/preview`,
      thumbnail: thumbnail ? `moviecut-media://library/${id}/thumbnail` : undefined,
      previewUnavailable, ...waveform,
    }
    const formatStart = Number(probe.format?.start_time) || 0
    this.entries.set(id, { asset, path, preview, thumbnail, videoIndex: video?.index, audioIndex: audio?.index, videoStart: (Number(video?.start_time) || formatStart) - formatStart, audioStart: (Number(audio?.start_time) || formatStart) - formatStart, demo })
    return asset
  }

  registerMissing(asset: Asset, path: string, demo?: string) {
    const missing = { ...asset, url: '', thumbnail: undefined, missing: true }
    this.entries.set(asset.id, { asset: missing, path, preview: '', demo, missing: true })
    return missing
  }

  async import(paths: string[]) {
    const assets: Asset[] = []
    const errors: string[] = []
    for (const path of new Set(paths)) {
      try {
        const existing = [...this.entries.values()].find(media => path === media.path && !media.missing)
        assets.push(existing?.asset ?? await this.register(path))
      } catch (error) {
        console.error(error)
        errors.push(`${basename(path)}：无法导入，请检查格式或文件是否可读`)
      }
    }
    return { assets, errors }
  }

  async serve(request: Request) {
    const url = new URL(request.url)
    const [, id, resource, extra] = url.pathname.split('/')
    const entry = url.hostname === 'library' && !extra ? this.entries.get(id) : undefined
    const file = resource === 'preview' ? entry?.preview : resource === 'thumbnail' ? entry?.thumbnail : undefined
    if (!file || !['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 404 })
    const info = await stat(file).catch(() => undefined)
    if (!info?.isFile() || !info.size) return new Response(null, { status: 404 })
    const headers = new Headers({ 'Accept-Ranges': 'bytes', 'Content-Type': mimeTypes[extname(file).toLowerCase()] ?? 'application/octet-stream' })
    const range = request.headers.get('range')
    let start = 0
    let end = info.size - 1
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range)
      if (match?.[1]) {
        start = Number(match[1])
        if (match[2]) end = Math.min(end, Number(match[2]))
      } else if (match?.[2]) {
        start = Math.max(0, info.size - Number(match[2]))
      } else {
        start = info.size
      }
      if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${info.size}` } })
      headers.set('Content-Range', `bytes ${start}-${end}/${info.size}`)
    }
    headers.set('Content-Length', String(end - start + 1))
    const body = request.method === 'HEAD' ? null : Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream<Uint8Array>
    return new Response(body, { status: range ? 206 : 200, headers })
  }
}
