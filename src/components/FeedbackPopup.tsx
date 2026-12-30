import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import { Link } from 'react-router-dom'
import { IconAlertTriangle, IconCheckCircle, IconTrash, IconX } from './icons'

export type FeedbackTone = 'success' | 'delete' | 'warning' | 'info'

export interface FeedbackPayload {
  title: string
  message: string
  tone?: FeedbackTone
  linkLabel?: string
  linkTo?: string
}

interface FeedbackContextValue {
  showPopup: (payload: FeedbackPayload) => void
  closePopup: () => void
}

const FeedbackCtx = createContext<FeedbackContextValue | null>(null)

export function useFeedback(): FeedbackContextValue {
  const ctx = useContext(FeedbackCtx)
  if (!ctx) {
    return {
      showPopup: () => undefined,
      closePopup: () => undefined,
    }
  }
  return ctx
}

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [popup, setPopup] = useState<FeedbackPayload | null>(null)

  const closePopup = useCallback(() => setPopup(null), [])
  const showPopup = useCallback((payload: FeedbackPayload) => {
    setPopup(payload)
  }, [])

  useEffect(() => {
    if (!popup) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePopup()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [popup, closePopup])

  const tone: FeedbackTone = popup?.tone ?? 'success'
  const iconStyle: Record<FeedbackTone, string> = {
    success: 'bg-emerald-50 text-emerald-700',
    delete: 'bg-rose-50 text-rose-700',
    warning: 'bg-amber-50 text-amber-800',
    info: 'bg-brand-50 text-brand-700',
  }

  return (
    <FeedbackCtx.Provider value={{ showPopup, closePopup }}>
      {children}
      {popup && (
        <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto px-4 pb-6 pt-10 sm:px-6 sm:pt-16">
          <div
            className="fixed inset-0 bg-slate-950/40"
            onClick={closePopup}
            aria-hidden="true"
          />
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="feedback-popup-title"
            className="ui-enter relative z-10 w-full max-w-md rounded-2xl border border-transparent bg-surface p-6 shadow-overlay"
          >
            <div className="flex items-start gap-3.5">
              <div
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${iconStyle[tone]}`}
              >
                {tone === 'delete' ? (
                  <IconTrash className="h-5 w-5" />
                ) : tone === 'warning' ? (
                  <IconAlertTriangle className="h-5 w-5" />
                ) : (
                  <IconCheckCircle className="h-5 w-5" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <h3
                  id="feedback-popup-title"
                  className="text-base font-semibold leading-6 text-ink"
                >
                  {popup.title}
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-ink-muted">{popup.message}</p>
              </div>
              <button
                type="button"
                onClick={closePopup}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-muted transition hover:bg-slate-100 hover:text-ink"
                aria-label="Tutup popup"
              >
                <IconX className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 flex flex-wrap justify-end gap-2 border-t border-line pt-4">
              {popup.linkLabel && popup.linkTo && (
                <Link
                  to={popup.linkTo}
                  onClick={closePopup}
                  className="btn-secondary"
                >
                  {popup.linkLabel}
                </Link>
              )}
              <button
                type="button"
                onClick={closePopup}
                autoFocus
                className="btn-primary px-5"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </FeedbackCtx.Provider>
  )
}
