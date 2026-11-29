import React from 'react';
import { createRoot } from 'react-dom/client';
import { App, MockTranscriptionProvider } from '@transcriptor/ui';
import { CapacitorTranscriptionProvider } from './provider.ts';
import './styles.css';

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root element');

const inCapacitor =
  typeof (window as Window & { Capacitor?: unknown }).Capacitor !== 'undefined';
// Browser preview and UI tests have no native bridge, so they exercise the same
// UI contract through the mock provider. Native bundles always use the adapter.
const provider = inCapacitor ? new CapacitorTranscriptionProvider() : new MockTranscriptionProvider();

createRoot(container).render(
  <React.StrictMode>
    <App provider={provider} />
  </React.StrictMode>,
);
