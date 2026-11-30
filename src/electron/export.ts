import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { ASPECTS, outputSize, positions, type ExportRequest } from '../shared/project'
import type { MediaLibrary, RegisteredMedia } from './media'
import { ffmpeg, run } from './process'

const base = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-progress', 'pipe:1', '-filter_complex_threads', '2']
const input = (file: string) => ['-protocol_whitelist', 'file,pipe', '-threads', '2', '-i', file]
const seconds = (time: number) => time.toFixed(8)
const stereo = 'aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo'
const silent = (duration: number) => `anullsrc=r=48000:cl=stereo,atrim=duration=${seconds(duration)}`

function tempo(speed: number) {
  if (speed < 0.5) return `atempo=0.5,atempo=${speed / 0.5}`
  if (speed > 2) return `atempo=2,atempo=${speed / 2}`
  return `atempo=${speed}`
}

function withProgress(duration: number, report: (progress: number) => void) {
  let buffer = ''
  return (chunk: string) => {
    buffer += chunk
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      // Older FFmpeg versions report microseconds under the out_time_ms key.
      const match = /^out_time_(?:us|ms)=(\d+)$/.exec(line)
      if (match) report(Math.min(1, Number(match[1]) / 1_000_000 / duration))
    }
  }
}

function available(library: MediaLibrary, id: string) {
  const media = library.get(id)
  if (!media || media.missing) throw new Error(`找不到素材：${media?.asset.name ?? id}`)
  return media
}

function audioFilter(media: RegisteredMedia, sourceIn: number, length: number, speed: number, volume: number, duration: number, stream: string) {
  const delay = Math.max(0, (media.audioStart ?? 0) - sourceIn)
  if (media.audioIndex == null || volume === 0 || delay >= length) return silent(duration)
  const delaySamples = Math.round(delay / speed * 48000)
  return `${stream}atrim=duration=${seconds(length - delay)},asetpts=PTS-STARTPTS,${stereo},${tempo(speed)},volume=${volume / 100},adelay=${delaySamples}S|${delaySamples}S,apad,atrim=duration=${seconds(duration)}`
}

export async function renderVideo(request: ExportRequest, library: MediaLibrary, destination: string, signal: AbortSignal, progress: (value: number) => void) {
  const { project, settings, titleImages } = request
  const aspect = project.aspect
  if (!ASPECTS.includes(aspect) || ![480, 720, 1080].includes(settings.height) || ![24, 30, 60].includes(settings.fps) || !['standard', 'high'].includes(settings.quality)) throw new Error('无效的导出设置')
  const entries = positions(project.clips)
  const timelineLength = entries.at(-1)?.end ?? 0
  if (!Number.isFinite(timelineLength) || timelineLength <= 0) throw new Error('请先在时间轴上添加视频或图片')
  const { width, height } = outputSize(aspect, settings.height)
  const fps = settings.fps
  const quality = settings.quality === 'high' ? '17' : '21'
  const work = await mkdtemp(join(tmpdir(), 'moviecut-'))
  let staging: string | undefined
  try {
    staging = await mkdtemp(join(dirname(destination), '.moviecut-export-'))
    const completed = join(staging, 'final.mp4')
    const segments: string[] = []
    let framesDone = 0
    for (const [index, { clip, start, end }] of entries.entries()) {
      signal.throwIfAborted()
      const media = available(library, clip.assetId)
      if (media.videoIndex == null) throw new Error(`素材没有视频轨：${media.asset.name}`)
      const frames = Math.max(1, Math.round(end * fps) - framesDone)
      framesDone += frames
      const length = clip.sourceOut - clip.sourceIn
      const duration = frames / fps
      const rotation = ((clip.rotation % 360) + 360) % 360
      const rotate = rotation === 90 ? 'transpose=clock,' : rotation === 270 ? 'transpose=cclock,' : rotation === 180 ? 'hflip,vflip,' : ''
      const sideways = rotation === 90 || rotation === 270
      const sourceWidth = (sideways ? media.asset.height : media.asset.width) || width
      const sourceHeight = (sideways ? media.asset.width : media.asset.height) || height
      const fit = Math.min(width / sourceWidth, height / sourceHeight) * clip.scale / 100
      const scaledWidth = Math.max(2, Math.round(sourceWidth * fit / 2) * 2)
      const scaledHeight = Math.max(2, Math.round(sourceHeight * fit / 2) * 2)
      const cropWidth = Math.min(width, scaledWidth)
      const cropHeight = Math.min(height, scaledHeight)
      const image = media.asset.kind === 'image'
      const video = `[0:${media.videoIndex}]${image ? 'trim=end_frame=1' : `trim=duration=${seconds(length)}`},setpts=(PTS-STARTPTS)/${clip.speed},${rotate}scale=${scaledWidth}:${scaledHeight}:flags=bicubic,setsar=1,format=yuv420p,crop=${cropWidth}:${cropHeight},pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,fps=${fps},tpad=stop_mode=clone:stop_duration=${seconds(duration)},trim=end_frame=${frames},setpts=PTS-STARTPTS[v]`
      const audio = `${audioFilter(media, clip.sourceIn, length, clip.speed, clip.volume, duration, `[0:${media.audioIndex}]`)}[a]`
      const filename = `part-${index}.mov`
      await run(ffmpeg, [
        ...base, ...(image ? [] : ['-ss', seconds(clip.sourceIn)]), ...input(media.path), '-filter_complex', `${video};${audio}`, '-map', '[v]', '-map', '[a]',
        '-map_metadata', '-1', '-metadata:s:v:0', 'rotate=0', '-c:v', 'libx264', '-preset', 'fast', '-crf', quality, '-threads', '3', '-c:a', 'pcm_s16le', '-video_track_timescale', '48000', join(work, filename),
      ], { signal, onOutput: withProgress(duration, fraction => progress(0.85 * (start + fraction * (end - start)) / timelineLength)) })
      segments.push(`file '${filename}'\nduration ${seconds(duration)}`)
    }
    const duration = framesDone / fps
    const list = join(work, 'concat.txt')
    await writeFile(list, `${segments.join('\n')}\n`)
    const args = [...base, '-f', 'concat', '-safe', '1', ...input(list)]
    const filters: string[] = []
    let videoMap = '0:v:0'
    let nextInput = 1
    for (const [index, title] of project.titles.entries()) {
      if (title.start >= duration || !title.text.trim()) continue
      const image = titleImages?.[title.id]
      if (typeof image !== 'string' || !image.startsWith('data:image/png;base64,') || image.length > 12_000_000) throw new Error('无法读取文字图层')
      const file = join(work, `title-${index}.png`)
      await writeFile(file, Buffer.from(image.slice('data:image/png;base64,'.length), 'base64'))
      args.push(...input(file))
      const output = `v${index}`
      filters.push(`[${videoMap}][${nextInput++}:v:0]overlay=enable='gte(t,${seconds(title.start)})*lt(t,${seconds(title.end)})'[${output}]`)
      videoMap = output
    }
    let audioMap = '0:a:0'
    if (project.music?.volume) {
      const music = project.music
      const media = available(library, music.assetId)
      args.push('-ss', seconds(music.sourceIn), ...input(media.path))
      filters.push(`${audioFilter(media, music.sourceIn, duration, 1, music.volume, duration, `[${nextInput}:${media.audioIndex}]`)}[music]`)
      filters.push(`[0:a:0][music]amix=inputs=2:duration=first:dropout_transition=0,volume=2,alimiter=limit=0.95:level=0:attack=1[aout]`)
      audioMap = 'aout'
    }
    const renderTitles = videoMap !== '0:v:0'
    args.push(...(filters.length ? ['-filter_complex', filters.join(';')] : []), '-map', renderTitles ? `[${videoMap}]` : videoMap, '-map', audioMap === 'aout' ? '[aout]' : audioMap)
    args.push(...(renderTitles ? ['-c:v', 'libx264', '-preset', 'fast', '-crf', quality, '-pix_fmt', 'yuv420p', '-threads', '3'] : ['-c:v', 'copy']))
    args.push('-t', seconds(duration), '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', completed)
    progress(0.85)
    await run(ffmpeg, args, { signal, onOutput: withProgress(duration, fraction => progress(0.85 + fraction * 0.14)) })
    signal.throwIfAborted()
    await rename(completed, destination)
    progress(1)
  } finally {
    await Promise.all([rm(work, { recursive: true, force: true }), staging ? rm(staging, { recursive: true, force: true }) : undefined])
  }
}
