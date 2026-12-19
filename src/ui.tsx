import * as Dialog from '@radix-ui/react-dialog'
import clsx from 'clsx'
import { AlertCircle, Inbox, LoaderCircle, X } from 'lucide-react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { translateNode, useLanguage } from './locale'

export function Button({ className, type = 'button', ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  const { t } = useLanguage()
  return <button type={type} className={clsx('button', className)} {...props}
    aria-label={props['aria-label'] ? t(props['aria-label']) : undefined}
    title={props.title ? t(props.title) : undefined}>{translateNode(props.children, t)}</button>
}

export function Field({ label, children }: { label: ReactNode; children: ReactNode }) {
  const { t } = useLanguage()
  return <label className="field"><span>{translateNode(label, t)}</span>{children}</label>
}

export function Modal({ title, children, close, wide = false }: { title: string; children: ReactNode; close: () => void; wide?: boolean }) {
  const { t } = useLanguage()
  return <Dialog.Root open onOpenChange={open => { if (!open) close() }}>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className={clsx('dialog-content', wide && 'dialog-wide')} aria-describedby={undefined}>
        <div className="dialog-heading">
          <Dialog.Title>{t(title)}</Dialog.Title>
          <Dialog.Close asChild><Button className="icon-button" aria-label="Close dialog"><X size={18} /></Button></Dialog.Close>
        </div>
        {translateNode(children, t)}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}

export function ErrorLine({ text }: { text?: string }) {
  const { t } = useLanguage()
  return text ? <p role="alert" className="notice error"><AlertCircle size={17} />{t(text)}</p> : null
}

export function Empty({ title, message }: { title: string; message?: string }) {
  const { t } = useLanguage()
  return <div className="empty"><Inbox size={29} /><strong>{t(title)}</strong>{message && <p>{t(message)}</p>}</div>
}

export function Loading() {
  const { t } = useLanguage()
  return <div className="empty" role="status"><LoaderCircle className="spin" size={23} /><span>{t('Loading…')}</span></div>
}

export function PageHeading({ title, description, actions }: { title: string; description: string; actions?: ReactNode }) {
  const { t } = useLanguage()
  return <header className="page-heading"><div><h1>{t(title)}</h1><p>{t(description)}</p></div>{actions && <div className="row">{actions}</div>}</header>
}

export function Status({ value }: { value: string }) {
  const { t } = useLanguage()
  return <span className={clsx('status', ['confirmed','available','active','completed','delivered','ready'].includes(value) && 'status-positive')}>{t(value.replaceAll('_', ' '))}</span>
}

