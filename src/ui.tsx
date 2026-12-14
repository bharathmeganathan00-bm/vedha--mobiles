import * as Dialog from '@radix-ui/react-dialog'
import clsx from 'clsx'
import { AlertCircle, Inbox, LoaderCircle, X } from 'lucide-react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'

export function Button({ className, type = 'button', ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} className={clsx('button', className)} {...props} />
}

export function Field({ label, children }: { label: ReactNode; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>
}

export function Modal({ title, children, close, wide = false }: { title: string; children: ReactNode; close: () => void; wide?: boolean }) {
  return <Dialog.Root open onOpenChange={open => { if (!open) close() }}>
    <Dialog.Portal>
      <Dialog.Overlay className="dialog-overlay" />
      <Dialog.Content className={clsx('dialog-content', wide && 'dialog-wide')} aria-describedby={undefined}>
        <div className="dialog-heading">
          <Dialog.Title>{title}</Dialog.Title>
          <Dialog.Close asChild><Button className="icon-button" aria-label="Close dialog"><X size={18} /></Button></Dialog.Close>
        </div>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}

export function ErrorLine({ text }: { text?: string }) {
  return text ? <p role="alert" className="notice error"><AlertCircle size={17} />{text}</p> : null
}

export function Empty({ title, message }: { title: string; message?: string }) {
  return <div className="empty"><Inbox size={29} /><strong>{title}</strong>{message && <p>{message}</p>}</div>
}

export function Loading() {
  return <div className="empty" role="status"><LoaderCircle className="spin" size={23} /><span>Loading…</span></div>
}

export function PageHeading({ title, description, actions }: { title: string; description: string; actions?: ReactNode }) {
  return <header className="page-heading"><div><h1>{title}</h1><p>{description}</p></div>{actions && <div className="row">{actions}</div>}</header>
}

export function Status({ value }: { value: string }) {
  return <span className={clsx('status', ['confirmed','available','active','completed','delivered','ready'].includes(value) && 'status-positive')}>{value.replaceAll('_', ' ')}</span>
}

