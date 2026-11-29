import React from 'react';
import { createRoot } from 'react-dom/client';
import { App, MockTranscriptionProvider } from '@transcriptor/ui';
import { TauriTranscriptionProvider } from './provider.ts';
import './styles.css';

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root element');

const inTauri = '__TAURI_INTERNALS__' in window || '__TAURI__' in window;
// Browser preview and UI tests have no native bridge, so they exercise the same
// UI contract through the mock provider. Native bundles always use the adapter.
const provider = inTauri ? new TauriTranscriptionProvider() : new MockTranscriptionProvider();

createRoot(container).render(
  <React.StrictMode>
    <App provider={provider} />
  </React.StrictMode>,
);
