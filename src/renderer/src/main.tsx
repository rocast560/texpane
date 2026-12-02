import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <div style={{ color: '#d1d1d1', background: '#262626', height: '100vh', padding: 24, fontFamily: 'Bahnschrift, Segoe UI, sans-serif' }}>
      TexPane
    </div>
  </StrictMode>,
);
