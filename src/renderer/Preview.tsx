import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AudioLines, ChevronDown, Clapperboard, Maximize, Pause, Play, SkipBack, SkipForward, Volume2, VolumeX } from 'lucide-react'
import { ASPECTS, clamp, formatClock, outputSize, positions, type Asset, type Aspect, type Project } from '../shared/project'
import { paintTitles } from './titles'
import { IconButton } from './ui'

interface Props {
  project: Project
  source: Asset | null
  time: number
  setTime: (time: number) => void
  playing: boolean
  setPlaying: (value: boolean) => void
  setAspect: (aspect: Aspect) => void
}

export function Preview({ project, source, time, setTime, playing, setPlaying, setAspect }: Props) {
  const entries = useMemo(() => positions(project.clips), [project.clips])
  const duration = source ? source.kind === 'image' ? 0 : source.duration : entries.at(-1)?.end ?? 0
  const entry = source ? undefined : entries.find(item => time < item.end) ?? entries.at(-1)
  const asset = source ?? project.assets.find(item => item.id === entry?.clip.assetId)
  const music = source ? null : project.music
  const soundtrack = music && project.assets.find(item => item.id === music.assetId)
  const areaRef = useRef<HTMLDivElement>(null)
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null)
  const musicRef = useRef<HTMLAudioElement>(null)
  const titleCanvas = useRef<HTMLCanvasElement>(null)
  const lastClock = useRef(0)
  const [muted, setMuted] = useState(false)
  const [area, setArea] = useState({ width: 0, height: 0 })
  const [fault, setFault] = useState('')
  const aspect = source && source.width && source.height ? source.width / source.height : (() => {
    const [width, height] = project.aspect.split(':').map(Number)
    return width / height
  })()
  const displayWidth = Math.min(area.width, area.height * aspect)
  const displayHeight = displayWidth / aspect
  const rotation = entry?.clip.rotation ?? 0
  const sideways = rotation === 90 || rotation === 270
  const ratio = asset?.width && asset.height ? asset.width / asset.height : aspect
  const rotatedRatio = sideways ? 1 / ratio : ratio
  const fitWidth = Math.min(displayWidth, displayHeight * rotatedRatio)
  const fitHeight = fitWidth / rotatedRatio
  const mediaWidth = sideways ? fitHeight : fitWidth
  const mediaHeight = sideways ? fitWidth : fitHeight
  const transform = { width: mediaWidth, height: mediaHeight, transform: `translate(-50%, -50%) rotate(${rotation}deg) scale(${(entry?.clip.scale ?? 100) / 100})` }
  const wantedTime = entry ? clamp(entry.clip.sourceIn + (time - entry.start) * entry.clip.speed, entry.clip.sourceIn, entry.clip.sourceOut) : time
  const mediaKey = `${asset?.id ?? ''}:${entry?.clip.id ?? 'source'}`
  const desired = useRef({ wantedTime, time, duration, playing, speed: 1, musicTime: 0, hasMedia: false, hasMusic: false })
  desired.current = {
    wantedTime, time, duration, playing, speed: entry?.clip.speed ?? 1,
    musicTime: time + (music?.sourceIn ?? 0), hasMedia: !!asset && !asset.missing && !asset.previewUnavailable && !fault && asset.kind !== 'image',
    hasMusic: !!soundtrack && !soundtrack.missing && !soundtrack.previewUnavailable && time + (music?.sourceIn ?? 0) < soundtrack.duration,
  }

  useEffect(() => {
    const area = areaRef.current
    if (!area) return
    const observer = new ResizeObserver(([entry]) => setArea({ width: entry.contentRect.width, height: entry.contentRect.height }))
    observer.observe(area)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => { setFault('') }, [mediaKey])

  function syncMedia(force = false) {
    const media = mediaRef.current
    const { wantedTime, playing, speed, hasMedia } = desired.current
    if (!media || !hasMedia) return
    media.playbackRate = speed
    if (media.readyState > 0 && (force || !playing || Math.abs(media.currentTime - wantedTime) > Math.max(0.22, speed * 0.12))) {
      if (Math.abs(media.currentTime - wantedTime) > 0.005) media.currentTime = Math.min(wantedTime, Number.isFinite(media.duration) ? Math.max(0, media.duration - 0.001) : wantedTime)
    }
    if (playing && media.paused && media.readyState >= 2) void media.play().catch(() => {})
    if (!playing && !media.paused) media.pause()
  }

  function syncMusic(force = false) {
    const audio = musicRef.current
    const { playing, musicTime, hasMusic } = desired.current
    if (!audio) return
    if (!hasMusic) { audio.pause(); return }
    if (audio.readyState > 0 && (force || Math.abs(audio.currentTime - musicTime) > 0.22)) audio.currentTime = musicTime
    if (playing && audio.paused && audio.readyState >= 2) void audio.play().catch(() => {})
    if (!playing && !audio.paused) audio.pause()
  }

  useEffect(() => {
    const media = mediaRef.current
    if (media) media.volume = (entry?.clip.volume ?? 100) / 100
    if (musicRef.current) musicRef.current.volume = (music?.volume ?? 0) / 100
    syncMedia()
    syncMusic()
  }, [time, playing, mediaKey, entry?.clip.speed, entry?.clip.volume, music?.volume, music?.sourceIn, soundtrack?.id, fault])

  useEffect(() => {
    if (!playing) return
    let frame = 0
    lastClock.current = performance.now()
    const tick = (now: number) => {
      const state = desired.current
      const elapsed = Math.max(0, (now - lastClock.current) / 1000)
      lastClock.current = now
      const media = mediaRef.current
      const stalled = state.hasMedia && media && (media.readyState < 2 || media.seeking)
      if (stalled && !musicRef.current?.paused) musicRef.current?.pause()
      if (!stalled) {
        const next = Math.min(state.duration, state.time + Math.min(elapsed, 0.1))
        setTime(next)
        if (next >= state.duration) { setPlaying(false); return }
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, setTime, setPlaying])

  const activeTitles = source ? [] : project.titles.filter(title => title.start <= time && time < title.end)
  const activeTitleIds = activeTitles.map(title => title.id).join(',')
  useEffect(() => {
    const canvas = titleCanvas.current
    if (canvas) paintTitles(canvas, activeTitles)
  }, [project.titles, activeTitleIds, project.aspect, source])
  const canvasSize = outputSize(project.aspect, 720)
  const reportMediaError = () => setFault('预览无法播放')
  const jump = (forward: boolean) => {
    const marks = source ? [0, duration] : [0, ...entries.map(item => item.end)]
    setTime(forward ? marks.find(mark => mark > time + 0.045) ?? duration : [...marks].reverse().find(mark => mark < time - 0.045) ?? 0)
  }

  return <section className="panel preview-panel">
    <header className="panel-heading preview-heading"><span>{source ? '素材预览' : '播放器'}</span><span className="preview-status"><i />{source ? '源素材' : '项目预览'}</span></header>
    <div className="preview-body"><div className="preview-area" ref={areaRef}>
      <div className="preview-stage" style={{ width: displayWidth, height: displayHeight }}>
        {asset?.kind === 'video' && asset.url && !asset.previewUnavailable && <video key={mediaKey} ref={element => { mediaRef.current = element }} className="preview-media" style={transform} src={asset.url} preload="auto" playsInline muted={muted} onLoadedMetadata={() => syncMedia(true)} onCanPlay={() => syncMedia()} onError={reportMediaError} />}
        {asset?.kind === 'image' && asset.url && <img className="preview-media" style={transform} src={asset.url} alt="" />}
        {asset?.kind === 'audio' && asset.url && !asset.previewUnavailable && <audio key={mediaKey} ref={element => { mediaRef.current = element }} src={asset.url} preload="auto" muted={muted} onLoadedMetadata={() => syncMedia(true)} onCanPlay={() => syncMedia()} onError={reportMediaError} />}
        {(!asset || asset.kind === 'audio' || asset.missing || asset.previewUnavailable || fault) && <div className="preview-empty">
          {asset?.kind === 'audio' ? <AudioLines size={30} /> : <Clapperboard size={29} />}<span>{fault || (asset?.missing ? '找不到原始素材' : asset?.previewUnavailable ? '素材无法预览' : asset?.kind === 'audio' ? asset.name : '将素材添加到时间轴开始剪辑')}</span>
        </div>}
        <canvas ref={titleCanvas} width={canvasSize.width} height={canvasSize.height} className="title-canvas" />
      </div>
    </div></div>
    {soundtrack?.url && !soundtrack.previewUnavailable && <audio key={soundtrack.id} ref={musicRef} src={soundtrack.url} preload="auto" muted={muted} onLoadedMetadata={() => syncMusic(true)} onCanPlay={() => syncMusic()} />}
    <footer className="player-footer">
      <div className="player-time"><strong>{formatClock(time, true)}</strong><span>/</span><span>{formatClock(duration, true)}</span></div>
      <div className="player-transport">
        <IconButton icon={SkipBack} label="上一剪辑点" disabled={!duration} onClick={() => jump(false)} />
        <IconButton icon={playing ? Pause : Play} className="play-button" label={playing ? '暂停 (空格)' : '播放 (空格)'} disabled={!duration} onClick={() => { if (!playing && time >= duration) setTime(0); setPlaying(!playing) }} />
        <IconButton icon={SkipForward} label="下一剪辑点" disabled={!duration} onClick={() => jump(true)} />
      </div>
      <div className="player-options">
        <IconButton icon={muted ? VolumeX : Volume2} label={muted ? '取消预览静音' : '预览静音'} onClick={() => setMuted(!muted)} />
        <label className="aspect-select" title="画面比例"><select aria-label="画面比例" value={project.aspect} onChange={event => setAspect(event.target.value as Aspect)}>{ASPECTS.map(aspect => <option key={aspect}>{aspect}</option>)}</select><ChevronDown size={11} /></label>
        <IconButton icon={Maximize} label="全屏预览" onClick={() => { if (document.fullscreenElement) void document.exitFullscreen(); else void areaRef.current?.requestFullscreen() }} />
      </div>
    </footer>
  </section>
}
