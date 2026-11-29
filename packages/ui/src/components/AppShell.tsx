import type { ReactNode } from 'react';

interface AppShellProps {
  children: ReactNode;
  onOpenModelManager?: () => void;
  canManageModels?: boolean;
  statusStrip?: ReactNode;
}

export function AppShell({ children, onOpenModelManager, canManageModels, statusStrip }: AppShellProps) {
  return (
    <div className="ts-app-shell">
      <header className="ts-header">
        <div className="ts-brand">
          <h1>Transcriptor</h1>
          <span className="ts-local-badge">Local only</span>
        </div>
        {canManageModels && onOpenModelManager ? (
          <button
            id="ts-model-manager-button"
            type="button"
            className="ts-button"
            onClick={onOpenModelManager}
          >
            Model manager
          </button>
        ) : null}
      </header>
      {statusStrip ? <div className="ts-status-strip">{statusStrip}</div> : null}
      {children}
      <footer className="ts-footer">
        Offline by design. Audio, transcripts, and models stay on this device unless you export them.
      </footer>
    </div>
  );
}
