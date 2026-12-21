import type { ReactNode } from "react";

export function PageHeader({ title, intro, children }: { title: string; intro?: ReactNode; children?: ReactNode }) {
  return (
    <div className="border-border bg-surface border-b">
      <div className="container-page py-10 sm:py-12">
        {children}
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{title}</h1>
        {intro && <p className="text-muted mt-3 max-w-2xl text-lg">{intro}</p>}
      </div>
    </div>
  );
}
