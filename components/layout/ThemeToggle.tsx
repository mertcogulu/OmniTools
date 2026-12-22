"use client";

import { Moon, Sun } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";
import { useI18n } from "./I18nProvider";

export const THEME_KEY = "tulyra:theme";

/** Inline, render-blocking script that applies the theme before first paint. */
export const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('${THEME_KEY}');var d=t?t==='dark':window.matchMedia('(prefers-color-scheme: dark)').matches;if(d)document.documentElement.classList.add('dark');}catch(e){}})();`;

function subscribe(cb: () => void) {
  const obs = new MutationObserver(cb);
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => obs.disconnect();
}

/** The saved theme, or the system preference when nothing is saved; null if storage is unavailable. */
function preferredDark(): boolean | null {
  try {
    const t = localStorage.getItem(THEME_KEY);
    return t ? t === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    return null;
  }
}

export function ThemeToggle() {
  const { common } = useI18n();
  // If React ever re-renders <html> on the client (it does after a hydration error), it resets
  // the element's attributes and drops the class set by THEME_INIT_SCRIPT. Put it back.
  useEffect(() => {
    const html = document.documentElement;
    const restore = () => {
      const dark = preferredDark();
      if (dark !== null && dark !== html.classList.contains("dark")) html.classList.toggle("dark", dark);
    };
    restore();
    const obs = new MutationObserver(restore);
    obs.observe(html, { attributes: true, attributeFilter: ["class"] });
    return () => obs.disconnect();
  }, []);
  const isDark = useSyncExternalStore(
    subscribe,
    () => document.documentElement.classList.contains("dark"),
    () => false,
  );

  function toggle() {
    const next = !isDark;
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem(THEME_KEY, next ? "dark" : "light");
    } catch {
      /* storage unavailable: theme lasts for this page view */
    }
  }

  return (
    <button
      type="button"
      onClick={toggle}
      className="btn btn-ghost btn-icon"
      aria-label={isDark ? common.header.themeLight : common.header.themeDark}
      title={common.header.themeToggle}
    >
      {isDark ? <Sun size={20} aria-hidden="true" /> : <Moon size={20} aria-hidden="true" />}
    </button>
  );
}
