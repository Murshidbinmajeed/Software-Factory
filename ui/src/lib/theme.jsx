import React, { createContext, useContext, useEffect, useState } from 'react';

// Light, dark, or the same as the computer. The choice is kept in the browser and
// shown by a "dark" class on <html>, which is what the colours in index.css switch on.
const KEY = 'theme';
const THEMES = ['system', 'light', 'dark'];
const Context = createContext({ theme: 'system', setTheme: () => {} });

const saved = () => {
  // 'mui-mode' is where the page kept the choice before it moved to shadcn/ui.
  const value = localStorage.getItem(KEY) || localStorage.getItem('mui-mode');
  return THEMES.includes(value) ? value : 'system';
};

const computer = () => window.matchMedia('(prefers-color-scheme: dark)');

const show = theme =>
  document.documentElement.classList.toggle('dark', theme === 'dark' || (theme === 'system' && computer().matches));

show(saved()); // before the first paint, so the page does not flash light

export function ThemeProvider({ children }) {
  const [theme, setThemeOnly] = useState(saved);
  useEffect(() => {
    show(theme);
    if (theme !== 'system') return undefined;
    const follow = () => show('system');
    computer().addEventListener('change', follow);
    return () => computer().removeEventListener('change', follow);
  }, [theme]);
  const setTheme = value => { localStorage.setItem(KEY, value); setThemeOnly(value); };
  return <Context.Provider value={{ theme, setTheme }}>{children}</Context.Provider>;
}

export const useTheme = () => useContext(Context);
