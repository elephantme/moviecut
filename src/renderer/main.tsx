import React from 'react'
import { createRoot } from 'react-dom/client'
import type { DesktopBridge } from '../shared/project'
import { App } from './App'
import './styles.css'

declare global {
  interface Window { moviecut: DesktopBridge }
}

createRoot(document.getElementById('root')!).render(<App />)
