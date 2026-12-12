import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// The shared stylesheet first: a feature's stylesheet then always follows it, in the entry chunk as in the lazy ones, and wins at equal specificity.
import './styles/index.css';
import { App } from './App.tsx';

const container = document.getElementById('root');
if (container === null) throw new Error('Missing #root element');
createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
