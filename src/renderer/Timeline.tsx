import { useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent, PointerEvent } from 'react'
import { AudioLines, Copy, Film, Magnet, Maximize2, Minus, Plus, Redo2, Scissors, Trash2, Type, Undo2 } from 'lucide-react'
import { clamp, clipLength, formatClock, MIN_CLIP, positions, type Clip, type Project } from '../shared/project'
import { IconButton, Waveform } from './ui'

export const MEDIA_DRAG = 'application/x-moviecut-asset'
export const AUDIO_DRAG = 'application/x-moviecut-audio'
export type Selection = { kind: 'clip' | 'title'; id: string } | { kind: 'music' } | null

interface Props {
  project: Project
  selection: Selection
  time: number
  choose: (selection: Selection, seek?: number) => void
  seek: (time: number) => void
  trim: (clip: Clip) => void
  move: (id: string, position: number) => void
  add: (id: string, position?: number) => void
  importFiles: (files: FileList, position?: number) => void
  split: () => void
  duplicate: () => void
  remove: () => void
  addTitle: () => void
  undo: () => void
  redo: () => void
  canUndo: boolean
  canRedo: boolean
  canSplit: boolean
  playing: boolean
}

const inset = 15
const scaleSteps = [0.15, 0.22, 0.33, 0.5, 0.75, 1, 1.25, 1.6, 2, 3, 4, 6, 8]
const rulerSteps = [1 / 30, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600]

export function Timeline({ project, selection, time, choose, seek, trim, move, add, importFiles, split, duplicate, remove, addTitle, undo, redo, canUndo, canRedo, canSplit, playing }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [availableWidth, setAvailableWidth] = useState(960)
  const [zoom, setZoom] = useState(5)
  const [snapping, setSnapping] = useState(true)
  const [drop, setDrop] = useState<number | null>(null)
  const [trimPreview, setTrimPreview] = useState<{ clip: Clip; index: number } | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const entries = useMemo(() => positions(project.clips), [project.clips])
  const displayEntries = useMemo(() => {
    if (!trimPreview) return entries
    const { clip, index } = trimPreview
    const original = entries[index]
    if (original?.clip.id !== clip.id) return entries
    if (clip.sourceIn > original.clip.sourceIn) {
      // Show the cut from the left until release, when the main track closes the space.
      const preview = [...entries]
      preview[index] = { ...original, clip, start: original.end - clipLength(clip) }
      return preview
    }
    return positions(project.clips.map(item => item.id === clip.id ? clip : item))
  }, [project.clips, trimPreview, entries])
  const duration = entries.at(-1)?.end ?? 0
  const px = clamp((availableWidth - inset * 2) / Math.max(28, duration * 1.25), 0.1, 86) * scaleSteps[zoom]
  const length = Math.max(displayEntries.at(-1)?.end ?? 0, duration)
  const axisWidth = Math.max(availableWidth, length * px + inset * 2 + 32)
  const labelStep = rulerSteps.find(step => step * px >= 65) ?? 3600
  const tickCount = Math.min(1800, Math.floor((axisWidth - inset) / (labelStep * px / 5)) + 1)
  const marker = inset + time * px
  const musicAsset = project.assets.find(asset => asset.id === project.music?.assetId)
  const musicDuration = musicAsset && project.music ? Math.max(0, Math.min(duration, musicAsset.duration - project.music.sourceIn)) : 0
  const musicPeaks = musicAsset?.waveform && musicAsset.waveformDuration && project.music ? musicAsset.waveform.slice(
    Math.floor(project.music.sourceIn / musicAsset.waveformDuration * musicAsset.waveform.length),
    Math.ceil((project.music.sourceIn + musicDuration) / musicAsset.waveformDuration * musicAsset.waveform.length),
  ) : []

  useEffect(() => {
    const scroll = scrollRef.current
    if (!scroll) return
    const observer = new ResizeObserver(([entry]) => setAvailableWidth(entry.contentRect.width))
    observer.observe(scroll)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const scroll = scrollRef.current
    if (playing && scroll && (marker >= scroll.scrollLeft + availableWidth - 25 || marker < scroll.scrollLeft)) scroll.scrollLeft = Math.max(0, marker - 80)
  }, [marker, availableWidth, playing])

  function timeAt(clientX: number) {
    const scroll = scrollRef.current
    return scroll ? (clientX - scroll.getBoundingClientRect().left + scroll.scrollLeft - inset) / px : 0
  }

  function boundaryAt(clientX: number) {
    const at = timeAt(clientX)
    const index = entries.findIndex(({ start, end }) => at < (start + end) / 2)
    return index < 0 ? entries.length : index
  }

  function scrub(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    event.preventDefault()
    seek(clamp(timeAt(event.clientX), 0, duration))
  }

  function editWithPointer(event: PointerEvent<HTMLElement>, clip: Clip, edge?: 'in' | 'out') {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const element = event.currentTarget
    const pointerId = event.pointerId
    const origin = event.clientX
    const entry = entries.find(item => item.clip.id === clip.id)!
    const cap = project.assets.find(asset => asset.id === clip.assetId)?.duration ?? clip.sourceOut
    const minimum = Math.min(clip.sourceOut - clip.sourceIn, MIN_CLIP * clip.speed)
    const originIndex = entries.indexOf(entry)
    const anchor = timeAt(origin)
    const screenPlayhead = time
    let moved = false
    let final: Clip | undefined
    let destination = originIndex
    element.setPointerCapture(pointerId)
    choose({ kind: 'clip', id: clip.id }, edge || time >= entry.start && time < entry.end ? undefined : entry.start)

    const update = (pointer: globalThis.PointerEvent) => {
      if (pointer.pointerId !== pointerId) return
      if (!moved && Math.abs(pointer.clientX - origin) < 3) return
      moved = true
      const delta = timeAt(pointer.clientX) - anchor
      if (!edge) {
        destination = boundaryAt(pointer.clientX)
        setDragging(clip.id)
        setDrop(destination)
        return
      }
      const endpoint = edge === 'in' ? entry.start : entry.end
      const adjusted = snapping && Math.abs(endpoint + delta - screenPlayhead) * px < 7 ? screenPlayhead - endpoint : delta
      final = edge === 'in'
        ? { ...clip, sourceIn: clamp(clip.sourceIn + adjusted * clip.speed, 0, clip.sourceOut - minimum) }
        : { ...clip, sourceOut: clamp(clip.sourceOut + adjusted * clip.speed, clip.sourceIn + minimum, cap) }
      setTrimPreview({ clip: final, index: originIndex })
    }
    const reset = () => {
      window.removeEventListener('pointermove', update, true)
      window.removeEventListener('pointerup', finish, true)
      window.removeEventListener('pointercancel', finish, true)
      window.removeEventListener('blur', reset)
      setTrimPreview(null)
      setDragging(null)
      setDrop(null)
    }
    const finish = (pointer: globalThis.PointerEvent) => {
      if (pointer.pointerId !== pointerId) return
      if (pointer.type === 'pointerup') update(pointer)
      reset()
      if (!moved || pointer.type !== 'pointerup') return
      if (final) trim(final)
      else move(clip.id, destination)
    }
    window.addEventListener('pointermove', update, true)
    window.addEventListener('pointerup', finish, true)
    window.addEventListener('pointercancel', finish, true)
    window.addEventListener('blur', reset)
  }

  const dragOver = (event: DragEvent, music = false) => {
    const { types } = event.dataTransfer
    if (!types.includes(music ? AUDIO_DRAG : MEDIA_DRAG) && !types.includes('Files')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    setDrop(music ? null : boundaryAt(event.clientX))
  }
  const dropped = (event: DragEvent, music = false) => {
    if (event.dataTransfer.files.length) return
    const id = event.dataTransfer.getData(music ? AUDIO_DRAG : MEDIA_DRAG)
    if (!id) return
    event.preventDefault()
    event.stopPropagation()
    setDrop(null)
    const asset = project.assets.find(asset => asset.id === id)
    if (asset && (!music || asset.kind === 'audio')) add(id, music ? undefined : boundaryAt(event.clientX))
  }
  const droppedFiles = (event: DragEvent) => {
    if (!event.dataTransfer.files.length) return
    event.preventDefault()
    setDrop(null)
    const onVideo = event.target instanceof Element && event.target.closest('.track.video-row')
    importFiles(event.dataTransfer.files, onVideo ? boundaryAt(event.clientX) : undefined)
  }
  const fit = () => { setZoom(5); if (scrollRef.current) scrollRef.current.scrollLeft = 0 }
  const selectClip = (clip: Clip, start: number, end: number) => choose({ kind: 'clip', id: clip.id }, time >= start && time < end ? undefined : start)

  return <section className="panel timeline-panel" aria-label="时间轴" onDrop={droppedFiles}>
    <div className="timeline-toolbar">
      <h2>时间轴</h2><i className="toolbar-divider" />
      <div className="toolbar-group"><IconButton icon={Undo2} label="撤销 (Ctrl/⌘ Z)" onClick={undo} disabled={!canUndo} /><IconButton icon={Redo2} label="重做 (Ctrl/⌘ Shift Z)" onClick={redo} disabled={!canRedo} /></div><i className="toolbar-divider" />
      <div className="toolbar-group"><IconButton icon={Scissors} label="切割片段 (B)" onClick={split} disabled={!canSplit} /><IconButton icon={Copy} label="复制片段 (Ctrl/⌘ D)" onClick={duplicate} disabled={selection?.kind !== 'clip'} /><IconButton icon={Trash2} label="删除选中项 (Delete)" onClick={remove} disabled={!selection} /><IconButton icon={Type} label="添加文字" onClick={addTitle} disabled={!duration} /></div>
      <div className="timeline-tools-end"><IconButton icon={Magnet} label="裁边吸附到播放头" aria-pressed={snapping} className={snapping ? 'active-tool' : ''} onClick={() => setSnapping(!snapping)} /><i className="toolbar-divider" />
        <IconButton icon={Maximize2} label="适配时间轴" onClick={fit} /><IconButton icon={Minus} label="缩小时间轴" onClick={() => setZoom(Math.max(0, zoom - 1))} disabled={zoom === 0} />
        <input className="zoom-slider" type="range" aria-label="时间轴缩放" min="0" max={scaleSteps.length - 1} value={zoom} style={{ '--range': `${zoom / (scaleSteps.length - 1) * 100}%` } as React.CSSProperties} onChange={event => setZoom(Number(event.target.value))} />
        <IconButton icon={Plus} label="放大时间轴" onClick={() => setZoom(Math.min(scaleSteps.length - 1, zoom + 1))} disabled={zoom === scaleSteps.length - 1} />
      </div>
    </div>
    <div className="timeline-grid">
      <div className="track-heads">
        <div className="ruler-head">{formatClock(time, true)}</div>
        <div className="track-head title-row"><Type size={15} /><span>文字</span></div>
        <div className="track-head video-row"><Film size={15} /><span>主视频</span></div>
        <div className="track-head audio-row"><AudioLines size={15} /><span>音频</span></div>
      </div>
      <div ref={scrollRef} className="timeline-scroll">
        <div className="timeline-axis" style={{ width: axisWidth }}>
          <div className="ruler" aria-label="拖动定位播放头" onPointerDown={scrub} onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) seek(clamp(timeAt(event.clientX), 0, duration)) }}>
            {Array.from({ length: tickCount }, (_, index) => {
              const time = index * labelStep / 5
              return <div className={`ruler-tick ${index % 5 === 0 ? 'major' : ''}`} key={index} style={{ left: inset + time * px }}>{index % 5 === 0 && <span>{labelStep < 1 ? `${formatClock(time)}.${Math.round(time % 1 * 100).toString().padStart(2, '0')}` : formatClock(time)}</span>}</div>
            })}
          </div>
          <div className="track title-row" onPointerDown={event => { if (event.target === event.currentTarget) choose(null, clamp(timeAt(event.clientX), 0, duration)) }}>
            {project.titles.map(title => <button type="button" key={title.id} className={`title-clip ${selection?.kind === 'title' && selection.id === title.id ? 'is-selected' : ''}`} style={{ left: inset + title.start * px, width: Math.max(2, (title.end - title.start) * px - 2) }} onClick={() => choose({ kind: 'title', id: title.id }, title.start)} title={title.text}><Type size={12} /><span>{title.text || '文字'}</span></button>)}
          </div>
          <div className="track video-row" onDragOver={event => dragOver(event)} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(null) }} onDrop={event => dropped(event)} onPointerDown={event => { if (event.target === event.currentTarget) choose(null, clamp(timeAt(event.clientX), 0, duration)) }}>
            {!project.clips.length && <div className="empty-track"><Plus size={16} /> 拖入视频或图片开始剪辑</div>}
            {displayEntries.map(({ clip, start, end }) => {
              const asset = project.assets.find(asset => asset.id === clip.assetId)
              const selected = selection?.kind === 'clip' && selection.id === clip.id
              return <div role="button" tabIndex={0} aria-label={asset?.name ?? '视频片段'} aria-pressed={selected} key={clip.id} title={asset?.name} className={`video-clip ${selected ? 'is-selected' : ''} ${dragging === clip.id ? 'is-dragging' : ''} ${asset?.missing ? 'is-missing' : ''}`} style={{ left: inset + start * px, width: Math.max(2, clipLength(clip) * px - 2) }} onPointerDown={event => editWithPointer(event, clip)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); selectClip(clip, start, end) } }}>
                <div className="clip-frames" style={asset?.thumbnail ? { backgroundImage: `url("${asset.thumbnail}")` } : undefined} />
                <div className="clip-label"><Film size={12} /><span>{asset?.name ?? '素材丢失'}</span>{clip.speed !== 1 && <small>{clip.speed}×</small>}</div>
                {clipLength(clip) * px >= 22 && <><span className="trim-handle trim-left" title="拖动裁切开头" onPointerDown={event => editWithPointer(event, clip, 'in')} /><span className="trim-handle trim-right" title="拖动裁切结尾" onPointerDown={event => editWithPointer(event, clip, 'out')} /></>}
              </div>
            })}
            {drop !== null && <div className="drop-marker" style={{ left: inset + (entries[drop - 1]?.end ?? 0) * px }} />}
          </div>
          <div className="track audio-row" onDragOver={event => dragOver(event, true)} onDrop={event => dropped(event, true)} onPointerDown={event => { if (event.target === event.currentTarget) choose(null, clamp(timeAt(event.clientX), 0, duration)) }}>
            {musicAsset && musicDuration > 0 ? <button type="button" className={`music-clip ${selection?.kind === 'music' ? 'is-selected' : ''}`} style={{ left: inset, width: Math.max(2, px * musicDuration - 2) }} title={musicAsset.name} onClick={() => choose({ kind: 'music' })}><span><AudioLines size={12} />{musicAsset.name}</span><Waveform peaks={musicPeaks} /></button> : <span className="empty-audio">拖入音频作为背景音乐</span>}
          </div>
          <div className="playhead" style={{ left: marker }} aria-hidden="true"><i /></div>
        </div>
      </div>
    </div>
    <footer className="timeline-footer"><span><i />主轨自动拼接</span><span>{project.clips.length} 个片段 <b>·</b> 时长 {formatClock(duration)}</span></footer>
  </section>
}
