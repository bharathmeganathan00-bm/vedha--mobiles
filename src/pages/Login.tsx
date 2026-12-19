import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { ArrowLeft, ArrowRight, Eye, EyeOff, LoaderCircle, LockKeyhole, Mail } from 'lucide-react'
import { db, errorText, supabase } from '../api'
import { originalLogo } from '../branding'
import { Button, ErrorLine } from '../ui'
import { Localized } from '../locale'

export default function Login({ recovery, recovered }: { recovery: boolean; recovered: () => void }) {
  const [reset, setReset] = useState(false)
  const [visible, setVisible] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const form = useForm<{ email: string; password: string }>()
  const title = recovery ? 'Set a new password' : reset ? 'Reset your password' : 'Welcome back'
  const submitLabel = recovery ? 'Save password' : reset ? 'Send reset link' : 'Sign in'
  const pendingLabel = recovery ? 'Saving password…' : reset ? 'Sending link…' : 'Signing in…'
  const { isSubmitting } = form.formState
  const submit = form.handleSubmit(async ({ email, password }) => {
    setError('')
    setNotice('')
    try {
      const api = db()
      if (recovery) {
        const { error } = await api.auth.updateUser({ password })
        if (error) throw error
        recovered()
      } else if (reset) {
        const { error } = await api.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin + '/reset-password' })
        if (error) throw error
        setNotice('If this address is registered, check your inbox for a reset link.')
      } else {
        const { error } = await api.auth.signInWithPassword({ email: email.trim(), password })
        if (error) throw error
      }
    } catch (issue) { setError(errorText(issue)) }
  })

  function toggleReset() {
    setReset(!reset)
    setVisible(false)
    setError('')
    setNotice('')
    form.setFocus('email')
  }

  return <Localized><main className="login">
    <div className="login-card">
      <div className="login-visual">
        <div className="login-visual-art">
          <img src="/images/sign-in-phones.jpg" alt="Two bronze smartphones on a dark display stand" width={1536} height={1024} fetchPriority="high" />
        </div>
      </div>
      <section className="login-panel" aria-labelledby="login-heading">
        <div className="login-content">
          <header className="login-brand">
            <div className="logo-frame"><img src={originalLogo} alt="Original red crowned VM logo" /></div>
            <strong>Vedha Mobiles</strong>
          </header>
          <div className="login-intro" key={title}>
            <h1 id="login-heading">{title}</h1>
            <p>{recovery ? 'Choose a password for your staff account.' : reset ? 'Enter your staff email to request a reset link.' : 'Sign in with your staff account.'}</p>
          </div>
          {!supabase && <p className="notice setup-note">Connect your V2 Supabase project to enable staff sign-in.</p>}
          <form className="form-stack" onSubmit={submit} aria-busy={isSubmitting}>
            {!recovery && <div className="field">
              <label htmlFor="login-email">Email address</label>
              <div className="input-icon">
                <Mail size={17} />
                <input id="login-email" type="email" placeholder="you@example.com" autoComplete="email" required {...form.register('email')} />
              </div>
            </div>}
            {(!reset || recovery) && <div className="field">
              <div className="login-field-top">
                <label htmlFor="login-password">{recovery ? 'New password' : 'Password'}</label>
                {!recovery && <Button className="text-button login-reset" disabled={isSubmitting} onClick={toggleReset}>Forgot password?</Button>}
              </div>
              <div className="input-icon">
                <LockKeyhole size={17} />
                <input id="login-password" required minLength={recovery ? 8 : undefined}
                  autoComplete={recovery ? 'new-password' : 'current-password'} type={visible ? 'text' : 'password'} {...form.register('password')} />
                <Button className="icon-button login-password-toggle" onClick={() => setVisible(!visible)} aria-label={visible ? 'Hide password' : 'Show password'}>
                  {visible ? <EyeOff size={16} /> : <Eye size={16} />}
                </Button>
              </div>
            </div>}
            <ErrorLine text={error} />
            {notice && <p className="notice" role="status">{notice}</p>}
            <Button type="submit" className="primary login-submit" disabled={isSubmitting || !supabase}>
              {isSubmitting ? pendingLabel : submitLabel}
              {isSubmitting ? <LoaderCircle size={18} className="spin" /> : <ArrowRight size={18} />}
            </Button>
            {reset && !recovery && <Button className="text-button login-reset" disabled={isSubmitting} onClick={toggleReset}><ArrowLeft size={16} />Back to sign in</Button>}
          </form>
        </div>
      </section>
    </div>
  </main></Localized>
}

