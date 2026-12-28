import '@fontsource-variable/nunito/wght.css';
import './ui/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { COLORS, FONT_FAMILY } from './ui/draw';

for (const [name, color] of Object.entries(COLORS)) document.documentElement.style.setProperty(`--${name}`, color);
document.documentElement.style.setProperty('--font', FONT_FAMILY);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
