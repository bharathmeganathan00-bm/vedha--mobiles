import { useEffect, useRef, useState } from 'react'
import type { IScannerControls } from '@zxing/browser'
import { ErrorLine } from './ui'

export default function Camera({ onRead, continuous = false }: { onRead: (value: string) => void; continuous?: boolean }) {
  const video = useRef<HTMLVideoElement>(null)
  const callback = useRef(onRead)
  const [error, setError] = useState('')
  useEffect(() => { callback.current = onRead }, [onRead])
  useEffect(() => {
    if (!video.current) return
    const element = video.current
    let active = true
    let controls: IScannerControls | undefined
    const seen = new Set<string>()
    void import('@zxing/browser').then(async ({ BrowserMultiFormatReader }) => {
      if (!active) return
      controls = await new BrowserMultiFormatReader().decodeFromConstraints({
        audio: false, video: { facingMode: { ideal: 'environment' } },
      }, element, (result, _error, session) => {
        if (!active || !result) return
        const value = result.getText().trim()
        if (continuous) {
          if (!value || seen.has(value)) return
          seen.add(value)
          callback.current(value)
        } else {
          active = false
          session.stop()
          callback.current(value)
        }
      })
      if (!active) controls.stop()
    }).catch(() => { if (active) setError('Camera unavailable. Check permission or use the scanner field.') })
    return () => { active = false; controls?.stop() }
  }, [continuous])
  return <><video ref={video} className="scanner-video" muted playsInline /><ErrorLine text={error} /></>
}

