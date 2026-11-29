import { useEffect, useRef } from 'react';
import { AlertIcon, CheckIcon, CloseIcon } from './Icons.tsx';

export type BannerKind = 'error' | 'warning' | 'success';

interface ErrorBannerProps {
  kind: BannerKind;
  message: string;
  code?: string;
  onRetry?: () => void;
  onDismiss: () => void;
}

export function ErrorBanner({ kind, message, code, onRetry, onDismiss }: ErrorBannerProps) {
  const bannerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (kind === 'error') bannerRef.current?.focus();
  }, [kind, message, code]);

  return (
    <div
      ref={bannerRef}
      className="ts-banner"
      data-kind={kind}
      role={kind === 'error' ? 'alert' : 'status'}
      tabIndex={kind === 'error' ? -1 : undefined}
    >
      {kind === 'success' ? <CheckIcon aria-hidden="true" /> : <AlertIcon aria-hidden="true" />}
      <p>
        {message}
        {code ? <> <code>{code}</code></> : null}
        {kind === 'error' ? ' Temporary files were cleaned up.' : null}
      </p>
      {onRetry ? (
        <button type="button" className="ts-button" onClick={onRetry}>Retry</button>
      ) : null}
      <button
        type="button"
        className="ts-button ts-icon-button"
        aria-label="Dismiss message"
        onClick={onDismiss}
      >
        <CloseIcon aria-hidden="true" />
      </button>
    </div>
  );
}
