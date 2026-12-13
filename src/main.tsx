import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { initPwaRuntime } from './lib/pwa';

initPwaRuntime();

createRoot(document.getElementById('root')!).render(<App />);
