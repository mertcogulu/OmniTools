"use client";

/**
 * Printable sheets laid out in millimetres and printed by the browser (D-102). An on-screen preview
 * is scaled to fit; a copy portalled to <body> as [data-print-root] is the only thing printed
 * (see the print rules in app/globals.css). "fixed" sheets are one page each; "flow" documents
 * run onto as many pages as their content needs.
 */
import { Printer } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { format } from "@/lib/i18n/format";
import { PAPER, type Paper } from "@/lib/print/paper";

export { defaultPaper, PAPER, type Paper } from "@/lib/print/paper";

export const SHEET_INK = "#1f2328";
export const SHEET_RULE = "#b8bec6";
export const SHEET_SHADE = "#eef1f4";
const MARGIN = 10; // mm, fixed sheets
const FLOW_MARGIN = 14; // mm, flowing documents

export function pageSize(paper: Paper, landscape: boolean) {
  const p = PAPER[paper];
  return landscape ? { w: p.h, h: p.w } : p;
}

const sheetFont = { color: SHEET_INK, fontFamily: "system-ui, sans-serif", fontSize: "10pt", lineHeight: 1.3 } as const;

function FixedPage({ w, h, children }: { w: number; h: number; children: ReactNode }) {
  return (
    <div className="sheet-page overflow-hidden bg-white shadow-md" style={{ ...sheetFont, width: `${w}mm`, height: `${h - 0.4}mm`, padding: `${MARGIN}mm`, boxSizing: "border-box" }}>
      <div className="flex h-full flex-col">{children}</div>
    </div>
  );
}

function useFitZoom(widthMm: number) {
  const box = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(0.5);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setZoom(Math.min(1, (e!.contentRect.width - 2) / ((widthMm * 96) / 25.4))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [widthMm]);
  return { box, zoom };
}

interface FixedProps {
  mode?: "fixed";
  paper: Paper;
  landscape: boolean;
  pages: ReactNode[];
  label: string;
}
interface FlowProps {
  mode: "flow";
  paper: Paper;
  landscape?: false;
  /** The whole document; the browser splits it into pages when printing. */
  children: ReactNode;
  label: string;
}

/** Preview plus print copy. In flow mode the preview marks where pages will break. */
export function PrintSheet(props: FixedProps | FlowProps) {
  const { w, h } = pageSize(props.paper, props.landscape ?? false);
  const { box, zoom } = useFitZoom(w);
  let preview: ReactNode;
  let print: ReactNode;
  let pageCss: string;
  if (props.mode === "flow") {
    const inner = h - 2 * FLOW_MARGIN;
    pageCss = `@page { size: ${w}mm ${h}mm; margin: ${FLOW_MARGIN}mm; }`;
    preview = (
      <div
        className="bg-white shadow-md"
        style={{
          ...sheetFont,
          width: `${w}mm`,
          minHeight: `${h}mm`,
          padding: `${FLOW_MARGIN}mm`,
          boxSizing: "border-box",
          // A line after every full page of content shows where printed pages will break.
          backgroundImage: `repeating-linear-gradient(to bottom, transparent 0, transparent calc(${inner}mm - 0.3mm), #f59e0b calc(${inner}mm - 0.3mm), #f59e0b ${inner}mm)`,
          backgroundOrigin: "content-box",
          backgroundClip: "content-box",
        }}
      >
        {props.children}
      </div>
    );
    print = (
      <div className="sheet-flow" style={sheetFont}>
        {props.children}
      </div>
    );
  } else {
    pageCss = `@page { size: ${w}mm ${h}mm; margin: 0; }`;
    const pages = props.pages.map((p, i) => (
      <FixedPage key={i} w={w} h={h}>
        {p}
      </FixedPage>
    ));
    preview = <div className="space-y-3">{pages}</div>;
    print = pages;
  }
  return (
    <>
      <div ref={box} className="max-h-[80vh] overflow-auto rounded-lg bg-[var(--color-surface-2,#e5e7eb)] p-px" role="region" aria-label={props.label} tabIndex={0} data-testid="sheet-preview">
        <div style={{ zoom }}>{preview}</div>
      </div>
      {createPortal(
        <div data-print-root="">
          <style>{pageCss}</style>
          {print}
        </div>,
        document.body,
      )}
    </>
  );
}

/** Print button with a hint on saving as PDF. */
export function PrintBar({ label, hint, pagesText, extra }: { label: string; hint: string; pagesText?: string; extra?: ReactNode }) {
  return (
    <div className="card space-y-2 p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-primary min-h-11 px-4" onClick={() => window.print()} data-testid="print">
          <Printer size={18} aria-hidden="true" /> {label}
        </button>
        {extra}
        {pagesText && (
          <span className="text-muted text-sm" data-testid="page-count">
            {pagesText}
          </span>
        )}
      </div>
      <p className="text-muted text-xs">{hint}</p>
    </div>
  );
}

export const pagesLabel = (template: string, n: number) => format(template, { n });
