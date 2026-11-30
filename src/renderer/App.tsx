import { useCallback, useEffect, useRef, useState } from 'react'
import type { DragEvent, ReactNode } from 'react'
import { ArrowUpRight, Check, ChevronDown, Clapperboard, Download, FilePlus2, FolderOpen, HardDrive, Keyboard, Pencil, Save, Upload, X } from 'lucide-react'
import { clamp, emptyProject, formatClock, makeClip, MIN_CLIP, outputSize, positions, projectLength, type Asset, type ExportSettings, type Project, type Title } from '../shared/project'
import { Inspector } from './Inspector'
import { MediaBin } from './MediaBin'
import { Preview } from './Preview'
import { Timeline, type Selection } from './Timeline'
import { paintTitles } from './titles'
import { Field, IconButton } from './ui'

interface History { project: Project; past: Project[]; future: Project[] }
const createHistory = (project: Project): History => ({ project, past: [], future: [] })
const desktop = window.moviecut
const modifier = desktop.platform === 'darwin' ? '⌘' : 'Ctrl'
const uid = () => crypto.randomUUID()
const errorText = (error: unknown) => String(error instanceof Error ? error.message : error).replace(/^Error invoking remote method '[^']+': Error: /, '')

function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog className="modal" ref={ref} aria-label={title} onCancel={event => { event.preventDefault(); close() }}>
    <div className="modal-heading"><h2>{title}</h2><IconButton icon={X} label="关闭" onClick={close} /></div>{children}
  </dialog>
}

function ExportDialog({ project, close, notify }: { project: Project; close: () => void; notify: (message: string) => void }) {
  const [settings, setSettings] = useState<ExportSettings>({ height: 1080, fps: 30, quality: 'standard' })
  const [progress, setProgress] = useState<number | null>(null)
  const [result, setResult] = useState('')
  const [error, setError] = useState('')
  const size = outputSize(project.aspect, settings.height)
  useEffect(() => desktop.onExportProgress(value => setProgress(previous => previous === null ? null : Math.max(value, previous))), [])
  async function start() {
    setProgress(0)
    setError('')
    try {
      const canvas = document.createElement('canvas')
      canvas.width = size.width
      canvas.height = size.height
      const titleImages = Object.fromEntries(project.titles.filter(title => title.text.trim()).map(title => {
        paintTitles(canvas, [title]); return [title.id, canvas.toDataURL('image/png')]
      }))
      const outcome = await desktop.exportVideo({ project, settings, titleImages })
      if (outcome.status === 'done') { setResult(outcome.path); notify('视频已导出') }
    } catch (error) {
      setError(errorText(error))
    } finally {
      setProgress(null)
    }
  }
  const dismiss = () => { if (progress !== null) void desktop.cancelExport(); else close() }
  return <Modal title={result ? '导出完成' : '导出视频'} close={dismiss}>
    <div className="modal-content">
      {result ? <div className="export-success"><Check size={25} /><div><strong>{result.split(/[/\\]/).at(-1)}</strong><span>{size.width} × {size.height} · {settings.fps} fps</span></div></div> : <>
        <div className="export-summary"><Clapperboard size={21} /><div><strong>{project.name}</strong><span>MP4 · {project.aspect} · {formatClock(projectLength(project))}</span></div></div>
        <Field label="分辨率"><select disabled={progress !== null} value={settings.height} onChange={event => setSettings({ ...settings, height: Number(event.target.value) as ExportSettings['height'] })}><option value={1080}>1080p</option><option value={720}>720p</option><option value={480}>480p</option></select></Field>
        <Field label="帧率"><select disabled={progress !== null} value={settings.fps} onChange={event => setSettings({ ...settings, fps: Number(event.target.value) as ExportSettings['fps'] })}>{[24, 30, 60].map(fps => <option key={fps} value={fps}>{fps} fps</option>)}</select></Field>
        <Field label="画质"><select disabled={progress !== null} value={settings.quality} onChange={event => setSettings({ ...settings, quality: event.target.value as ExportSettings['quality'] })}><option value="standard">标准</option><option value="high">高画质</option></select></Field>
        {progress !== null && <div className="export-progress"><progress aria-label="导出进度" value={progress} max={1} /><span>{Math.floor(progress * 100)}%</span></div>}
        {error && <p role="alert" className="error-message">{error}</p>}
      </>}
    </div>
    <footer className="modal-actions">
      <button type="button" className="secondary-button" onClick={dismiss}>{result ? '完成' : progress !== null ? '取消导出' : '取消'}</button>
      {result ? <button type="button" className="primary-button" onClick={() => void desktop.revealFile(result)}><FolderOpen size={15} /> 在文件夹中显示</button>
        : <button type="button" className="primary-button" disabled={progress !== null} onClick={() => void start()}><Download size={15} />{progress !== null ? '正在导出…' : '选择位置并导出'}</button>}
    </footer>
  </Modal>
}

function Shortcuts({ close }: { close: () => void }) {
  const shortcuts = [['播放 / 暂停', '空格'], ['前进 / 后退一帧', '← / →'], ['到时间轴起点 / 终点', 'Home / End'], ['在播放头处切割', 'B'], ['复制选中片段', `${modifier} D`], ['删除选中项', 'Delete / Backspace'], ['撤销', `${modifier} Z`], ['重做', `${modifier} Shift Z`], ['导入素材', `${modifier} I`], ['保存项目', `${modifier} S`]]
  return <Modal title="键盘快捷键" close={close}><div className="shortcut-list">{shortcuts.map(([action, keys]) => <div key={action}><span>{action}</span><kbd>{keys}</kbd></div>)}</div></Modal>
}

export function App() {
  const [history, setHistory] = useState<History>(() => createHistory(emptyProject()))
  const historyRef = useRef(history)
  const changeGroup = useRef({ key: '', at: 0 })
  const project = history.project
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [source, setSource] = useState<Asset | null>(null)
  const sourceTime = useRef(0)
  const [sourcePosition, setSourcePosition] = useState(0)
  const [selection, setSelection] = useState<Selection>(null)
  const [importing, setImporting] = useState(false)
  const [dropDepth, setDropDepth] = useState(0)
  const [fileDropOnTimeline, setFileDropOnTimeline] = useState(false)
  const [modal, setModal] = useState<'export' | 'keys' | 'new' | 'open' | null>(null)
  const [menu, setMenu] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [notice, setNotice] = useState<{ message: string; error: boolean } | null>(null)
  const [draftStatus, setDraftStatus] = useState<'saving' | 'saved' | 'error'>('saving')
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const menuRef = useRef<HTMLDivElement>(null)
  const titleInput = useRef<HTMLInputElement>(null)
  const projectEpoch = useRef(0)
  const duration = projectLength(project)

  const showNotice = useCallback((message: string, error = false) => {
    clearTimeout(noticeTimer.current)
    setNotice({ message, error })
    noticeTimer.current = setTimeout(() => setNotice(null), error ? 7500 : 3200)
  }, [])

  function updateHistory(next: History) {
    historyRef.current = next
    setHistory(next)
  }

  const replaceProject = (next: Project, first = false) => {
    projectEpoch.current++
    updateHistory(createHistory(next))
    changeGroup.current = { key: '', at: 0 }
    setPlaying(false)
    setSource(null)
    setSelection(first && next.clips.length ? { kind: 'clip', id: next.clips[0].id } : null)
    setTime(first && next.clips[0]?.id.startsWith('demo-clip') ? Math.min(2.4, projectLength(next)) : 0)
  }

  useEffect(() => {
    void desktop.loadDraft().then(next => replaceProject(next, true)).catch(error => showNotice(errorText(error), true)).finally(() => setReady(true))
    return () => clearTimeout(noticeTimer.current)
  }, [showNotice])

  useEffect(() => {
    if (!ready) return
    let active = true
    setDraftStatus('saving')
    void desktop.saveDraft(project).then(() => { if (active) setDraftStatus('saved') }).catch(() => { if (active) setDraftStatus('error') })
    return () => { active = false }
  }, [project, ready])

  useEffect(() => {
    if (!menu) return
    const outside = (event: globalThis.PointerEvent) => { if (!menuRef.current?.contains(event.target as Node)) setMenu(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [menu])

  useEffect(() => {
    if (renaming) titleInput.current?.select()
  }, [renaming])

  function commit(next: Project, group = '') {
    const previous = historyRef.current
    if (next === previous.project) return
    const length = projectLength(next)
    if (next.clips !== previous.project.clips) {
      const titles = next.titles.flatMap(title => title.start >= length ? [] : [{ ...title, end: Math.min(title.end, length) }])
      next = { ...next, titles }
      setTime(current => Math.min(current, length))
    }
    const sameGroup = group && changeGroup.current.key === group && Date.now() - changeGroup.current.at < 1200
    const past = sameGroup ? previous.past : [...previous.past.slice(-79), previous.project]
    changeGroup.current = { key: group, at: Date.now() }
    updateHistory({ project: next, past, future: [] })
  }

  function stepHistory(redo: boolean) {
    const previous = historyRef.current
    const next = redo ? previous.future[0] : previous.past.at(-1)
    if (!next) return
    changeGroup.current = { key: '', at: 0 }
    setPlaying(false)
    setSource(null)
    setTime(current => Math.min(current, projectLength(next)))
    setSelection(current => current?.kind === 'clip' && next.clips.some(clip => clip.id === current.id) || current?.kind === 'title' && next.titles.some(title => title.id === current.id) || current?.kind === 'music' && next.music ? current : null)
    updateHistory(redo ? { project: next, past: [...previous.past, previous.project], future: previous.future.slice(1) }
      : { project: next, past: previous.past.slice(0, -1), future: [previous.project, ...previous.future] })
  }

  function choose(next: Selection, at?: number) {
    setSource(null)
    setPlaying(false)
    setSelection(next)
    if (at != null) setTime(at)
  }

  function seek(at: number) {
    setSource(null)
    setPlaying(false)
    setTime(at)
  }

  const updateSourcePosition = useCallback((position: number) => { sourceTime.current = position; setSourcePosition(position) }, [])

  function previewAsset(asset: Asset) {
    if (source?.id === asset.id) return
    setPlaying(false)
    setSource(asset)
    updateSourcePosition(0)
  }

  function placeAssets(current: Project, assets: Asset[], index = current.clips.length) {
    const available = assets.filter(asset => !asset.missing)
    if (!available.length) return
    const addedClips = available.filter(asset => asset.kind !== 'audio').map(asset => makeClip(asset, uid()))
    const audio = available.filter(asset => asset.kind === 'audio').at(-1)
    const music = audio ? { assetId: audio.id, sourceIn: 0, volume: 35 } : current.music
    if (!addedClips.length) {
      commit({ ...current, music })
      choose({ kind: 'music' })
      if (!current.clips.length) showNotice('添加视频或图片后，背景音乐将随时间轴播放')
      return
    }
    const position = clamp(index, 0, current.clips.length)
    const clips = [...current.clips]
    clips.splice(position, 0, ...addedClips)
    commit({ ...current, clips, music })
    choose({ kind: 'clip', id: addedClips[0].id }, positions(clips)[position].start)
  }

  function addAsset(id: string, index?: number) {
    const current = historyRef.current.project
    const asset = current.assets.find(asset => asset.id === id)
    if (asset) placeAssets(current, [asset], index)
  }

  function moveClip(id: string, boundary: number) {
    const current = historyRef.current.project
    const index = current.clips.findIndex(clip => clip.id === id)
    const target = boundary > index ? boundary - 1 : boundary
    if (index < 0 || index === target) return
    const clips = [...current.clips]
    const [clip] = clips.splice(index, 1)
    clips.splice(target, 0, clip)
    commit({ ...current, clips })
    choose({ kind: 'clip', id }, positions(clips)[target].start)
  }

  function editClip(clip: Project['clips'][number], group?: string) {
    const current = historyRef.current.project
    const before = current.clips.find(item => item.id === clip.id)
    if (!before || Object.entries(clip).every(([key, value]) => before[key as keyof typeof before] === value)) return
    const entry = positions(current.clips).find(item => item.clip.id === clip.id)
    const clips = current.clips.map(original => original.id === clip.id ? clip : original)
    const after = positions(clips).find(item => item.clip.id === clip.id)
    const changesTiming = before.sourceIn !== clip.sourceIn || before.sourceOut !== clip.sourceOut || before.speed !== clip.speed
    commit({ ...current, clips }, group && `${clip.id}-${group}`)
    if (entry && after && changesTiming && time >= entry.start && time < entry.end) {
      const sourceTime = before.sourceIn + (time - entry.start) * before.speed
      setTime(clamp(after.start + (sourceTime - clip.sourceIn) / clip.speed, after.start, Math.max(after.start, after.end - 0.001)))
    }
  }

  const splitEntry = !source && positions(project.clips).find(entry => time >= entry.start + MIN_CLIP && time <= entry.end - MIN_CLIP && (selection?.kind !== 'clip' || entry.clip.id === selection.id))
  function split() {
    if (!splitEntry) return
    const current = historyRef.current.project
    const index = current.clips.findIndex(clip => clip.id === splitEntry.clip.id)
    if (index < 0) return
    const { clip, start } = splitEntry
    const cut = clip.sourceIn + (time - start) * clip.speed
    const right = { ...clip, id: uid(), sourceIn: cut }
    const clips = [...current.clips]
    clips.splice(index, 1, { ...clip, sourceOut: cut }, right)
    commit({ ...current, clips })
    choose({ kind: 'clip', id: right.id })
  }

  function duplicate() {
    if (selection?.kind !== 'clip') return
    const current = historyRef.current.project
    const index = current.clips.findIndex(clip => clip.id === selection.id)
    if (index < 0) return
    const copies = [...current.clips]
    const clip = { ...copies[index], id: uid() }
    copies.splice(index + 1, 0, clip)
    commit({ ...current, clips: copies })
    choose({ kind: 'clip', id: clip.id }, positions(copies)[index + 1].start)
  }

  function remove() {
    if (!selection) return
    const current = historyRef.current.project
    const next = selection.kind === 'clip' ? { ...current, clips: current.clips.filter(clip => clip.id !== selection.id) }
      : selection.kind === 'title' ? { ...current, titles: current.titles.filter(title => title.id !== selection.id) } : { ...current, music: null }
    commit(next)
    choose(null)
  }

  function addTitle() {
    if (!duration) return
    const current = historyRef.current.project
    const start = Math.max(0, Math.min(time, duration - 0.25))
    const title: Title = { id: uid(), text: '添加文字', start, end: Math.min(duration, start + 3), size: 56, color: '#ffffff', position: 'bottom' }
    commit({ ...current, titles: [...current.titles, title] })
    choose({ kind: 'title', id: title.id }, start)
  }

  async function importAssets(paths?: string[], placement?: { index?: number }) {
    if (importing || !ready || paths?.length === 0) return
    const epoch = projectEpoch.current
    const beforeId = placement?.index === undefined ? undefined : historyRef.current.project.clips[placement.index]?.id
    setImporting(true)
    try {
      const result = await (paths ? desktop.importPaths(paths) : desktop.importMedia())
      if (projectEpoch.current !== epoch) return
      const current = historyRef.current.project
      const added = result.assets.filter(asset => !current.assets.some(item => item.id === asset.id))
      const withAssets = added.length ? { ...current, assets: [...current.assets, ...added] } : current
      if (placement) {
        const index = beforeId ? current.clips.findIndex(clip => clip.id === beforeId) : -1
        placeAssets(withAssets, result.assets, index < 0 ? undefined : index)
      } else commit(withAssets)
      if (result.errors.length) showNotice(result.errors.join('\n'), true)
      else if (added.length) showNotice(`已导入 ${added.length} 个素材`)
    } catch (error) {
      showNotice(errorText(error), true)
    } finally { setImporting(false) }
  }

  async function save() {
    setMenu(false)
    try {
      const path = await desktop.saveProject(historyRef.current.project)
      if (path) { showNotice('项目已保存'); return true }
    } catch (error) { showNotice(errorText(error), true) }
    return false
  }

  async function switchProject(action: 'new' | 'open') {
    setModal(null)
    try {
      const next = await (action === 'new' ? desktop.newProject() : desktop.openProject())
      if (next) replaceProject(next)
    } catch (error) { showNotice(errorText(error), true) }
  }

  function requestProject(action: 'new' | 'open') {
    setMenu(false)
    if (historyRef.current.past.length) setModal(action)
    else void switchProject(action)
  }

  function dropFiles(files: FileList, placement?: { index?: number }) {
    const paths = [...files].map(file => desktop.filePath(file)).filter(Boolean)
    void importAssets(paths, placement)
  }

  function onFileDrop(event: DragEvent) {
    if (!event.dataTransfer.files.length) return
    setDropDepth(0)
    setFileDropOnTimeline(false)
    if (event.defaultPrevented) return
    event.preventDefault()
    dropFiles(event.dataTransfer.files)
  }

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase()
      if (key === 'escape' && menu) { setMenu(false); return }
      if (!ready || modal || (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable]'))) return
      const command = event.metaKey || event.ctrlKey
      const max = source?.kind === 'image' ? 0 : source?.duration ?? duration
      const jump = source ? updateSourcePosition : setTime
      let action: (() => void) | undefined
      if (command && key === 'z') action = () => stepHistory(event.shiftKey)
      if (command && key === 'y') action = () => stepHistory(true)
      if (command && key === 'd') action = duplicate
      if (command && key === 's') action = () => { void save() }
      if (command && key === 'i') action = () => { void importAssets() }
      if (!command && !event.altKey) {
        if (key === ' ' && max) action = () => {
          if (!playing && (source ? sourcePosition : time) >= max) jump(0)
          setPlaying(!playing)
        }
        if (key === 'b') action = split
        if (key === 'delete' || key === 'backspace') action = remove
        if (['arrowleft', 'arrowright', 'home', 'end'].includes(key)) action = () => {
          setPlaying(false)
          jump(key === 'home' ? 0 : key === 'end' ? max : clamp((source ? sourcePosition : time) + (key === 'arrowright' ? 1 : -1) / 30, 0, max))
        }
      }
      if (action) { event.preventDefault(); action() }
    }
    window.addEventListener('keydown', down)
    return () => window.removeEventListener('keydown', down)
  })

  const rename = () => {
    const name = titleInput.current?.value.trim().slice(0, 100)
    if (name && name !== project.name) commit({ ...historyRef.current.project, name })
    setRenaming(false)
  }

  return <div className={`app-shell ${desktop.platform === 'darwin' ? 'mac-shell' : ''}`} onDragEnter={event => {
    if (event.dataTransfer.types.includes('Files')) {
      event.preventDefault()
      setDropDepth(value => value + 1)
      setFileDropOnTimeline(event.target instanceof Element && !!event.target.closest('.timeline-panel'))
    }
  }} onDragOver={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy' } }} onDragLeave={event => {
    if (event.dataTransfer.types.includes('Files')) setDropDepth(value => Math.max(0, value - 1))
  }} onDrop={onFileDrop}>
    <header className="app-header">
      <div className="header-left"><div className="wordmark"><span><Clapperboard size={18} strokeWidth={2.3} /></span>MovieCut</div><i className="toolbar-divider" />
        <div className="file-menu" ref={menuRef}><button type="button" className="menu-toggle" aria-expanded={menu} onClick={() => setMenu(!menu)} disabled={!ready}>文件 <ChevronDown size={12} /></button>
          {menu && <div className="menu-popover"><button type="button" onClick={() => requestProject('new')}><FilePlus2 size={15} />新建项目</button><button type="button" onClick={() => requestProject('open')}><FolderOpen size={15} />打开项目</button><button type="button" onClick={() => void save()}><Save size={15} />保存项目 <kbd>{modifier} S</kbd></button></div>}
        </div>
      </div>
      <div className="project-heading">{renaming ? <input ref={titleInput} defaultValue={project.name} maxLength={100} aria-label="项目名称" onBlur={rename} onKeyDown={event => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') { event.currentTarget.value = project.name; setRenaming(false) }
      }} /> : <button type="button" className="project-name" onClick={() => setRenaming(true)} disabled={!ready} title="重命名项目"><span>{project.name}</span><Pencil size={12} /></button>}</div>
      <div className="header-right"><span className={`draft-state ${draftStatus === 'error' ? 'draft-error' : ''}`}><HardDrive size={13} />{!ready ? '正在加载' : draftStatus === 'saved' ? '已自动保存' : draftStatus === 'saving' ? '保存中…' : '自动保存失败'}</span><IconButton icon={Keyboard} label="键盘快捷键" onClick={() => setModal('keys')} /><button type="button" className="primary-button export-button" disabled={!duration} onClick={() => { setPlaying(false); setModal('export') }}><ArrowUpRight size={17} />导出视频</button></div>
    </header>
    <main className="editor">
      <div className="upper-editor">
        <MediaBin assets={project.assets} sourceId={source?.id} importing={importing || !ready} onImport={() => void importAssets()} preview={previewAsset} add={addAsset} />
        <Preview project={project} source={source} time={source ? sourcePosition : time} setTime={source ? updateSourcePosition : setTime} playing={playing} setPlaying={setPlaying} setAspect={aspect => { if (aspect !== project.aspect) commit({ ...historyRef.current.project, aspect }) }} />
        <Inspector project={project} selection={selection} editClip={editClip} editMusic={(music, group) => commit({ ...historyRef.current.project, music }, group)} editTitle={(title, group) => {
          const current = historyRef.current.project
          commit({ ...current, titles: current.titles.map(original => original.id === title.id ? title : original) }, group && `${title.id}-${group}`)
        }} updateProject={(values, group) => commit({ ...historyRef.current.project, ...values }, group)} />
      </div>
      <Timeline project={project} selection={selection} time={time} choose={choose} seek={seek} trim={editClip} move={moveClip} add={addAsset} importFiles={(files, index) => dropFiles(files, { index })} split={split} duplicate={duplicate} remove={remove} addTitle={addTitle} undo={() => stepHistory(false)} redo={() => stepHistory(true)} canUndo={!!history.past.length} canRedo={!!history.future.length} canSplit={!!splitEntry} playing={playing && !source} />
    </main>
    {dropDepth > 0 && !fileDropOnTimeline && <div className="file-drop-overlay"><div><Upload size={23} />释放以导入素材</div></div>}
    {notice && <div className={`toast ${notice.error ? 'toast-error' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.error ? <HardDrive size={15} /> : <Check size={15} />}<span>{notice.message}</span><IconButton icon={X} label="关闭通知" onClick={() => setNotice(null)} /></div>}
    {modal === 'keys' && <Shortcuts close={() => setModal(null)} />}
    {modal === 'export' && <ExportDialog project={project} close={() => setModal(null)} notify={showNotice} />}
    {(modal === 'new' || modal === 'open') && <Modal close={() => setModal(null)} title={modal === 'new' ? '新建项目' : '打开项目'}><div className="modal-content"><p className="switch-notice">保存当前项目后，可以随时重新打开它。</p></div><div className="modal-actions switch-actions"><button type="button" className="ghost-button" onClick={() => setModal(null)}>取消</button><button type="button" className="secondary-button" onClick={() => void switchProject(modal)}>直接继续</button><button type="button" className="primary-button" onClick={() => { void save().then(saved => { if (saved) return switchProject(modal) }) }}>保存并继续</button></div></Modal>}
  </div>
}
