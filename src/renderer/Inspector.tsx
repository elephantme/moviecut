import { useState } from 'react'
import { AudioLines, Clapperboard, Film, Gauge, RotateCcw, SlidersHorizontal, Type, Volume2, VolumeX } from 'lucide-react'
import { ASPECTS, clamp, clipLength, formatClock, MIN_CLIP, projectLength, SPEEDS, type Asset, type Clip, type Music, type Project, type Title } from '../shared/project'
import type { Selection } from './Timeline'
import { Field, IconButton } from './ui'

interface Props {
  project: Project
  selection: Selection
  editClip: (clip: Clip, group?: string) => void
  editMusic: (music: Music, group?: string) => void
  editTitle: (title: Title, group?: string) => void
  updateProject: (project: Partial<Project>, group?: string) => void
}

export function NumberField({ value, name, min, max, step = 1, onChange }: { value: number; name: string; min: number; max: number; step?: number; onChange: (number: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  return <input type="number" className="number-field" aria-label={name} min={min} max={max} step={step} value={draft ?? Number(value.toFixed(3))}
    onChange={event => setDraft(event.target.value)} onBlur={() => {
      if (draft?.trim() && Number.isFinite(Number(draft))) onChange(clamp(Number(draft), min, max))
      setDraft(null)
    }} onKeyDown={event => {
      if (event.key === 'Enter') event.currentTarget.blur()
      if (event.key === 'Escape') { event.stopPropagation(); setDraft(null) }
    }} />
}

function Slider({ name, value, min = 0, max = 100, onChange }: { name: string; value: number; min?: number; max?: number; onChange: (value: number) => void }) {
  return <div className="slider-field"><input type="range" min={min} max={max} aria-label={name} value={value} style={{ '--range': `${(value - min) / (max - min) * 100}%` } as React.CSSProperties} onChange={event => onChange(Number(event.target.value))} /><div className="number-with-unit"><NumberField name={`${name}百分比`} value={value} min={min} max={max} onChange={onChange} /><span>%</span></div></div>
}

function ClipInspector({ clip, asset, change }: { clip: Clip; asset?: Asset; change: Props['editClip'] }) {
  const [tab, setTab] = useState<'video' | 'audio' | 'speed'>('video')
  const edit = (values: Partial<Clip>, group?: string) => change({ ...clip, ...values }, group)
  const minimum = Math.min(clip.sourceOut - clip.sourceIn, MIN_CLIP * clip.speed)
  return <>
    <div className="inspector-tabs" role="group" aria-label="片段属性分类">
      <button type="button" onClick={() => setTab('video')} aria-pressed={tab === 'video'}><Film size={15} />画面</button>
      <button type="button" onClick={() => setTab('audio')} aria-pressed={tab === 'audio'}><AudioLines size={15} />音频</button>
      <button type="button" onClick={() => setTab('speed')} aria-pressed={tab === 'speed'}><Gauge size={15} />变速</button>
    </div>
    <div className="inspector-body">
      {tab === 'video' && <>
        <div className="inspector-section"><div className="section-title"><span>画面变换</span><IconButton icon={RotateCcw} label="重置画面变换" onClick={() => edit({ scale: 100, rotation: 0 })} /></div>
          <Field label="缩放"><Slider name="缩放" value={clip.scale} min={25} max={200} onChange={scale => edit({ scale }, 'scale')} /></Field>
          <Field label="旋转"><select value={clip.rotation} onChange={event => edit({ rotation: Number(event.target.value) })}>{[0, 90, 180, 270].map(rotation => <option key={rotation} value={rotation}>{rotation}°</option>)}</select></Field>
        </div>
        <div className="inspector-section"><div className="section-title"><span>裁切范围</span></div>
          <Field label="入点"><div className="number-with-unit"><NumberField name="片段入点" value={clip.sourceIn} min={0} max={clip.sourceOut - minimum} step={0.01} onChange={sourceIn => edit({ sourceIn })} /><span>s</span></div></Field>
          <Field label="出点"><div className="number-with-unit"><NumberField name="片段出点" value={clip.sourceOut} min={clip.sourceIn + minimum} max={asset?.duration ?? clip.sourceOut} step={0.01} onChange={sourceOut => edit({ sourceOut })} /><span>s</span></div></Field>
        </div>
        <div className="inspector-section asset-detail"><span>素材</span><strong title={asset?.name}>{asset?.name ?? '原始素材丢失'}</strong><small>{asset?.width && asset.height ? `${asset.width} × ${asset.height} · ` : ''}{formatClock(clipLength(clip), true)}</small></div>
      </>}
      {tab === 'audio' && <div className="inspector-section"><div className="section-title"><span>原声</span><IconButton icon={clip.volume ? Volume2 : VolumeX} label={clip.volume ? '将片段静音' : '恢复片段原声'} disabled={!asset?.hasAudio} onClick={() => edit({ volume: clip.volume ? 0 : 100 })} /></div>
        {asset?.hasAudio ? <Field label="音量"><Slider name="片段音量" value={clip.volume} onChange={volume => edit({ volume }, 'volume')} /></Field> : <p className="inspector-hint">此片段没有原声音轨。</p>}</div>}
      {tab === 'speed' && <div className="inspector-section"><div className="section-title"><span>播放速度</span><IconButton icon={RotateCcw} label="恢复原速" onClick={() => edit({ speed: 1 })} /></div>
        <Field label="倍速"><select value={clip.speed} onChange={event => edit({ speed: Number(event.target.value) })}>{[...new Set([...SPEEDS, clip.speed])].sort((a, b) => a - b).map(speed => <option key={speed} value={speed}>{speed}×</option>)}</select></Field>
        <div className="inspector-hint">调整后时长 {formatClock(clipLength(clip), true)}</div></div>}
    </div>
  </>
}

export function Inspector({ project, selection, editClip, editMusic, editTitle, updateProject }: Props) {
  const clip = selection?.kind === 'clip' ? project.clips.find(clip => clip.id === selection.id) : undefined
  const title = selection?.kind === 'title' ? project.titles.find(title => title.id === selection.id) : undefined
  const music = selection?.kind === 'music' ? project.music : null
  const musicAsset = music ? project.assets.find(asset => asset.id === music.assetId) : undefined
  const duration = projectLength(project)
  return <aside className="panel inspector-panel">
    <header className="panel-heading">属性<SlidersHorizontal size={15} /></header>
    {clip && <ClipInspector key={clip.id} clip={clip} asset={project.assets.find(asset => asset.id === clip.assetId)} change={editClip} />}
    {title && <div className="inspector-body"><div className="inspector-section"><div className="section-title"><span><Type size={15} /> 文字</span></div>
      <textarea aria-label="文字内容" placeholder="输入显示在视频上的文字" rows={3} maxLength={300} value={title.text} onChange={event => editTitle({ ...title, text: event.target.value }, 'text')} />
      <Field label="字号"><NumberField name="文字字号" value={title.size} min={20} max={120} onChange={size => editTitle({ ...title, size })} /></Field>
      <Field label="颜色"><input type="color" aria-label="文字颜色" value={title.color} onChange={event => editTitle({ ...title, color: event.target.value }, 'color')} /></Field>
      <Field label="位置"><select value={title.position} onChange={event => editTitle({ ...title, position: event.target.value as Title['position'] })}><option value="top">顶部</option><option value="center">居中</option><option value="bottom">底部</option></select></Field>
    </div><div className="inspector-section"><div className="section-title"><span>显示区间</span></div>
      <Field label="开始 (秒)"><NumberField name="文字开始时间" value={title.start} min={0} max={Math.max(0, title.end - 0.05)} step={0.01} onChange={start => editTitle({ ...title, start })} /></Field>
      <Field label="结束 (秒)"><NumberField name="文字结束时间" value={title.end} min={Math.min(duration, title.start + 0.05)} max={duration} step={0.01} onChange={end => editTitle({ ...title, end })} /></Field>
    </div></div>}
    {music && <div className="inspector-body"><div className="inspector-section"><div className="section-title"><span><AudioLines size={15} /> 背景音乐</span><IconButton icon={music.volume ? Volume2 : VolumeX} label={music.volume ? '将背景音乐静音' : '恢复背景音乐'} onClick={() => editMusic({ ...music, volume: music.volume ? 0 : 35 })} /></div>
      <Field label="音量"><Slider name="背景音乐音量" value={music.volume} onChange={volume => editMusic({ ...music, volume }, 'music-volume')} /></Field>
      <Field label="起播点"><div className="number-with-unit"><NumberField name="背景音乐起播点" value={music.sourceIn} min={0} max={Math.max(0, (musicAsset?.duration ?? music.sourceIn) - 0.05)} step={0.01} onChange={sourceIn => editMusic({ ...music, sourceIn })} /><span>s</span></div></Field>
      <div className="asset-detail"><strong>{musicAsset?.name ?? '素材丢失'}</strong></div>
    </div></div>}
    {!clip && !title && !music && <div className="inspector-body"><div className="inspector-section"><div className="section-title"><span><Clapperboard size={15} /> 项目设置</span></div>
      <Field label="画面比例"><select value={project.aspect} onChange={event => updateProject({ aspect: event.target.value as Project['aspect'] })}>{ASPECTS.map(aspect => <option key={aspect}>{aspect}</option>)}</select></Field>
      <Field label="项目时长"><span className="mono">{formatClock(duration, true)}</span></Field>
      <p className="inspector-hint">选中时间轴上的片段以编辑属性。</p>
    </div></div>}
  </aside>
}
