import { useEffect, useRef, useState } from 'react'
import type { IScannerControls } from '@zxing/browser'
import { ErrorLine } from './ui'

export default function Camera({ onRead }: { onRead: (value: string) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const callback = useRef(onRead)
  const [error, setError] = useState('')
  useEffect(() => { callback.current = onRead }, [onRead])
  useEffect(() => {
    if (!video.current) return
    const element = video.current
    let active = true
    let controls: IScannerControls | undefined
    void import('@zxing/browser').then(async ({ BrowserMultiFormatReader }) => {
      if (!active) return
      controls = await new BrowserMultiFormatReader().decodeFromConstraints({
        audio: false, video: { facingMode: { ideal: 'environment' } },
      }, element, (result, _error, session) => {
        if (!active || !result) return
        active = false
        session.stop()
        callback.current(result.getText())
      })
      if (!active) controls.stop()
    }).catch(() => { if (active) setError('Camera unavailable. Check permission or use the scanner field.') })
    return () => { active = false; controls?.stop() }
  }, [])
  return <><video ref={video} className="scanner-video" muted playsInline /><ErrorLine text={error} /></>
}

