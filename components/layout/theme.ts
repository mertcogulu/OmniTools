/**
 * Theme constants shared by the root layouts (Server Components) and ThemeToggle.
 *
 * Keep this module free of "use client". A Server Component that imports a value from a
 * "use client" module does not get the value: it gets a client reference, which the browser
 * resolves only after loading that module's chunk. The layouts put THEME_INIT_SCRIPT inside
 * <head>, so when the chunk was still loading, hydration of <head> suspended; React then
 * resumed hydration of <body> at the wrong node, failed with error #418, re-rendered the
 * whole document on the client and dropped the `dark` class (D-106).
 */
export const THEME_KEY = "tulyra:theme";

/** Inline, render-blocking script that applies the theme before first paint. */
export const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('${THEME_KEY}');var d=t?t==='dark':window.matchMedia('(prefers-color-scheme: dark)').matches;if(d)document.documentElement.classList.add('dark');}catch(e){}})();`;
