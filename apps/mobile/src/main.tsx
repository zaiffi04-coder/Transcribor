import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@transcriptor/ui';
import { CapacitorTranscriptionProvider } from './provider.ts';
import './styles.css';

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root element');

const provider = new CapacitorTranscriptionProvider();

createRoot(container).render(
  <React.StrictMode>
    <App provider={provider} />
  </React.StrictMode>,
);
