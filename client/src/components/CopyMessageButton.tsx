import { useEffect, useRef, useState } from 'react'

/** How long the copy button shows that it copied before going back to its icon. */
const CONFIRMATION_MS = 1500

/**
 * What the copy button shows for the latest copy attempt. `attempt` tells two equal
 * outcomes apart, so that copying again restarts the confirmation.
 */
export type CopyFeedback =
  | { kind: 'idle' }
  | { kind: 'copied' | 'denied'; attempt: number }

const IDLE: CopyFeedback = { kind: 'idle' }

/** Shown when the browser will not let the page write to the clipboard. The message stays selectable, so it can still be copied by hand. */
export const COPY_DENIED_NOTICE = 'Could not copy. Select the text and copy it manually.'

/**
 * Puts a message on the clipboard as the markdown it was written in. A browser that
 * refuses access, because the Clipboard API is missing or the write is rejected, comes
 * back as "denied" instead of an error.
 */
export async function copyMessage(text: string, clipboard: Pick<Clipboard, 'writeText'> | undefined = navigator.clipboard): Promise<'copied' | 'denied'> {
  if (!clipboard) return 'denied'
  try {
    await clipboard.writeText(text)
    return 'copied'
  } catch {
    return 'denied'
  }
}

/** Calls `backToCopy` once the confirmation has been shown long enough. Returns a function that cancels that. */
export function showConfirmationThen(backToCopy: () => void): () => void {
  const timer = setTimeout(backToCopy, CONFIRMATION_MS)
  return () => clearTimeout(timer)
}

/** Copying one message, and what the button should show about the latest attempt. */
export function useCopyMessage(text: string): { feedback: CopyFeedback; copy: () => void } {
  const [feedback, setFeedback] = useState<CopyFeedback>(IDLE)
  const attempts = useRef(0)
  useEffect(() => (feedback.kind === 'copied' ? showConfirmationThen(() => setFeedback(IDLE)) : undefined), [feedback])
  return {
    feedback,
    copy: () => {
      const attempt = ++attempts.current
      void copyMessage(text).then((kind) => setFeedback({ kind, attempt }))
    },
  }
}

/** The copy button and the status line after it, for the latest copy attempt. */
export function CopyMessageButtonView({ feedback, onCopy }: { feedback: CopyFeedback; onCopy: () => void }) {
  const copied = feedback.kind === 'copied'
  const denied = feedback.kind === 'denied'
  return (
    <>
      {/* The label is the one the issue asks for. `lang` lets a screen reader voice it in Portuguese. */}
      <button type="button" className={`message-action${copied ? ' is-copied' : ''}`} lang="pt-BR" aria-label="Copiar mensagem" onClick={onCopy}>
        {copied ? <CheckIcon className="message-action-icon" /> : <CopyIcon className="message-action-icon" />}
      </button>
      {/* Always in the page, so that screen readers announce each change of it. */}
      <span role="status" className={denied ? 'message-copy-status is-denied' : 'message-copy-status sr-only'}>
        {copied ? 'Message copied' : denied ? COPY_DENIED_NOTICE : ''}
      </span>
    </>
  )
}

/** Copies a whole message as markdown. Confirms on its own icon for a moment, or shows a notice when the browser refuses. */
export function CopyMessageButton({ text }: { text: string }) {
  const { feedback, copy } = useCopyMessage(text)
  return <CopyMessageButtonView feedback={feedback} onCopy={copy} />
}

function CopyIcon({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="7" y="7" width="10" height="10" rx="2" />
      <path d="M13 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2" />
    </svg>
  )
}

function CheckIcon({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4.5 10.5l3.5 3.5 7.5-8" />
    </svg>
  )
}
