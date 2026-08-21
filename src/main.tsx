import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './ui/App';
import './styles.css';

// No StrictMode: the 3D views manage heavy imperative WebGL lifecycles and
// double-mounting them in dev buys nothing.
ReactDOM.createRoot(document.getElementById('root')!).render(<App />);
