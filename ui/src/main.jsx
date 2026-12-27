import React from 'react';
import { createRoot } from 'react-dom/client';
import CssBaseline from '@mui/material/CssBaseline';
import { ThemeProvider } from '@mui/material/styles';
import '@fontsource/roboto/400.css';
import '@fontsource/roboto/500.css';
import '@fontsource/roboto/700.css';

import App from './App.jsx';
import theme from './theme.js';

createRoot(document.getElementById('root')).render(
  // defaultMode "system" follows the computer's light/dark setting until the
  // user picks one with the switch in the top bar; MUI remembers that choice.
  <ThemeProvider theme={theme} defaultMode="system">
    <CssBaseline enableColorScheme />
    <App />
  </ThemeProvider>,
);
