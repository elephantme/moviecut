import type { Title } from '../shared/project'

export function paintTitles(canvas: HTMLCanvasElement, titles: Title[]) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const { width, height } = canvas
  ctx.clearRect(0, 0, width, height)
  for (const title of titles) {
    if (!title.text.trim()) continue
    const size = title.size * height / 1080
    const lines = title.text.split(/\r?\n/).slice(0, 6)
    const lineHeight = size * 1.2
    ctx.font = `650 ${size}px system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = title.color
    ctx.shadowColor = 'rgba(0,0,0,0.65)'
    ctx.shadowBlur = size * 0.28
    ctx.shadowOffsetY = size * 0.06
    const center = title.position === 'top' ? height * 0.14 + (lines.length - 1) * lineHeight / 2
      : title.position === 'bottom' ? height * 0.86 - (lines.length - 1) * lineHeight / 2 : height / 2
    lines.forEach((line, index) => ctx.fillText(line, width / 2, center + (index - (lines.length - 1) / 2) * lineHeight, width * 0.9))
  }
}
