import type { ButtonHTMLAttributes, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

export function IconButton({ icon: Icon, label, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string }) {
  return <button type="button" title={label} aria-label={label} className={`icon-button ${className}`} {...props}><Icon size={16} strokeWidth={1.8} /></button>
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>
}

export function Waveform({ peaks = [] }: { peaks?: number[] }) {
  return <div className="waveform" aria-hidden="true">{peaks.map((peak, index) => <i key={index} style={{ height: `${Math.max(3, peak)}%` }} />)}</div>
}
