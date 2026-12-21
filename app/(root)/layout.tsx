import type { ReactNode } from "react";
import "../globals.css";
import { THEME_INIT_SCRIPT } from "@/components/layout/ThemeToggle";
import { CONTENT_SECURITY_POLICY, IS_PRODUCTION_BUILD } from "@/lib/privacy/csp";

/** Root layout for "/" only: a language picker outside the locale tree. */
export default function RootLandingLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {IS_PRODUCTION_BUILD && <meta httpEquiv="Content-Security-Policy" content={CONTENT_SECURITY_POLICY} />}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="flex min-h-dvh items-center justify-center">{children}</body>
    </html>
  );
}
