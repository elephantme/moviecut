import { useState } from 'react'
import { AudioLines, Film, Image, ListVideo, Plus, Upload, Video } from 'lucide-react'
import { formatClock, type Asset, type MediaKind } from '../shared/project'
import { AUDIO_DRAG, MEDIA_DRAG } from './Timeline'
import { IconButton, Waveform } from './ui'

const filters: { id: 'all' | MediaKind; name: string }[] = [{ id: 'all', name: '全部' }, { id: 'video', name: '视频' }, { id: 'audio', name: '音频' }, { id: 'image', name: '图片' }]
const kindIcon = { video: Video, audio: AudioLines, image: Image }

export function MediaBin({ assets, sourceId, importing, onImport, preview, add }: { assets: Asset[]; sourceId?: string; importing: boolean; onImport: () => void; preview: (asset: Asset) => void; add: (id: string) => void }) {
  const [filter, setFilter] = useState<'all' | MediaKind>('all')
  const visible = assets.filter(asset => filter === 'all' || asset.kind === filter)
  return <section className="panel media-panel">
    <header className="panel-heading"><span><ListVideo size={16} /> 素材库</span><span className="media-count">{assets.length} 个素材</span></header>
    <div className="bin-controls">
      <button type="button" className="import-button" onClick={onImport} disabled={importing}><Upload size={15} strokeWidth={2} /><span>{importing ? '正在导入…' : '导入素材'}</span><kbd>{window.moviecut.platform === 'darwin' ? '⌘' : 'Ctrl'} I</kbd></button>
      <div className="media-filters" role="group" aria-label="筛选素材">{filters.map(item => <button type="button" key={item.id} aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>{item.name}</button>)}</div>
    </div>
    <div className="asset-grid">
      {visible.map(asset => {
        const Kind = kindIcon[asset.kind]
        return <div key={asset.id} className={`asset-card ${sourceId === asset.id ? 'selected-asset' : ''}`}>
          <button type="button" className="asset-main" aria-label={`预览 ${asset.name}`} onClick={() => preview(asset)} onDoubleClick={() => add(asset.id)} draggable={!asset.missing}
            onDragStart={event => { event.dataTransfer.setData(asset.kind === 'audio' ? AUDIO_DRAG : MEDIA_DRAG, asset.id); event.dataTransfer.effectAllowed = 'copy' }}>
            <div className={`asset-thumbnail ${asset.kind}-thumbnail`}>
              {asset.thumbnail ? <img src={asset.thumbnail} draggable={false} alt="" /> : <Kind size={24} strokeWidth={1.5} />}
              {asset.kind === 'audio' && <Waveform peaks={asset.waveform} />}
              {asset.kind !== 'image' && <span className="asset-duration">{formatClock(asset.duration)}</span>}
            </div>
            <span className="asset-name" title={asset.name}><Kind size={12} /><span>{asset.name}</span></span>
          </button>
          <IconButton icon={Plus} label={`添加 ${asset.name} 到时间轴`} className="asset-add" disabled={asset.missing} onClick={() => add(asset.id)} />
        </div>
      })}
      {!visible.length && <div className="bin-empty"><Film size={25} /><span>{assets.length ? '没有此类型的素材' : '拖入视频、音频或图片'}</span></div>}
    </div>
    <div className="bin-footer"><span className="small-drop-icon"><Plus size={14} /></span><span>拖拽文件到此处导入</span></div>
  </section>
}
