import { spawn } from 'node:child_process'

export const ffmpeg = process.env.MOVIECUT_FFMPEG || (require('@ffmpeg-installer/ffmpeg') as { path: string }).path
export const ffprobe = process.env.MOVIECUT_FFPROBE || (require('@ffprobe-installer/ffprobe') as { path: string }).path

export function run(binary: string, args: string[], options: { signal?: AbortSignal; onOutput?: (data: string) => void } = {}) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(binary, args, { windowsHide: true, signal: options.signal })
    let output = ''
    let errors = ''
    child.stdout.setEncoding('utf8').on('data', (data: string) => {
      output += data
      options.onOutput?.(data)
    })
    child.stderr.setEncoding('utf8').on('data', (data: string) => { errors = (errors + data).slice(-6000) })
    let launchError: Error | undefined
    child.on('error', error => { launchError = error })
    child.on('close', code => {
      if (launchError) reject(launchError)
      else if (code === 0) resolve(output)
      else reject(new Error(errors.trim() || `媒体进程退出 (${code})`))
    })
  })
}
