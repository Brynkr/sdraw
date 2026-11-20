import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './app/App';
import { ErrorBoundary } from './app/ErrorBoundary';
import './app/app.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary name="HouseRotator"><App /></ErrorBoundary>
  </React.StrictMode>,
);
