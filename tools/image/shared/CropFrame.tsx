"use client";

/**
 * A crop frame over a picture (an image or a video frame): drag the frame or its corners, move it
 * with the arrow keys, pick an aspect ratio or type exact pixels. Shared by Crop image and Crop video.
 */
import { useId, useRef, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import { centredRect, clampRect, withAspect, type Rect, type Size } from "./geometry";

export const ASPECTS: { id: string; ratio: number | null }[] = [
  { id: "free", ratio: null },
  { id: "original", ratio: null },
  { id: "1:1", ratio: 1 },
  { id: "4:3", ratio: 4 / 3 },
  { id: "3:2", ratio: 3 / 2 },
  { id: "16:9", ratio: 16 / 9 },
  { id: "3:4", ratio: 3 / 4 },
  { id: "9:16", ratio: 9 / 16 },
];

export function NumberField({ label, value, onChange, unit, max }: { label: string; value: string; onChange: (v: string) => void; unit: string; max: number }) {
  const id = useId();
  return (
    <div className="w-32">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <div className="mt-1 flex items-center gap-1.5">
        <input id={id} className="input" type="number" inputMode="numeric" min={1} max={max} value={value} onChange={(e) => onChange(e.target.value)} />
        <span className="text-muted text-sm">{unit}</span>
      </div>
    </div>
  );
}

type Handle = "move" | "nw" | "ne" | "sw" | "se";

/** `children` is the picture, drawn at `bounds`' shape; the frame is laid over it. */
export function CropFrame({ bounds, crop, setCrop, aspect, setAspect, disabled, helpId, children }: { bounds: Size; crop: Rect; setCrop: (r: Rect) => void; aspect: string; setAspect: (a: string) => void; disabled: boolean; helpId: string; children: ReactNode }) {
  const { common } = useI18n();
  const t = common.imageTool;
  const frameRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ handle: Handle; startX: number; startY: number; start: Rect; scale: number } | null>(null);
  const ratioOf = (id: string) => (id === "original" ? bounds.width / bounds.height : (ASPECTS.find((a) => a.id === id)?.ratio ?? null));
  const ratio = ratioOf(aspect);

  function chooseAspect(id: string) {
    setAspect(id);
    setCrop(centredRect(bounds, ratioOf(id)));
  }

  function onPointerDown(e: ReactPointerEvent, handle: Handle) {
    if (disabled || !frameRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const scale = bounds.width / frameRef.current.getBoundingClientRect().width;
    drag.current = { handle, startX: e.clientX, startY: e.clientY, start: crop, scale };
  }

  function onPointerMove(e: ReactPointerEvent) {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.startX) * d.scale;
    const dy = (e.clientY - d.startY) * d.scale;
    const s = d.start;
    if (d.handle === "move") {
      setCrop(clampRect({ ...s, x: s.x + dx, y: s.y + dy }, bounds));
      return;
    }
    // Resize from a corner; the opposite corner stays put.
    const west = d.handle.includes("w");
    const north = d.handle.includes("n");
    let x1 = west ? s.x + dx : s.x;
    let y1 = north ? s.y + dy : s.y;
    let x2 = west ? s.x + s.width : s.x + s.width + dx;
    let y2 = north ? s.y + s.height : s.y + s.height + dy;
    x1 = Math.max(0, Math.min(x1, x2 - 1));
    y1 = Math.max(0, Math.min(y1, y2 - 1));
    x2 = Math.min(bounds.width, Math.max(x2, x1 + 1));
    y2 = Math.min(bounds.height, Math.max(y2, y1 + 1));
    let w = x2 - x1;
    let h = y2 - y1;
    if (ratio) {
      if (w / h > ratio) w = h * ratio;
      else h = w / ratio;
      if (west) x1 = x2 - w;
      if (north) y1 = y2 - h;
    }
    setCrop(clampRect({ x: x1, y: y1, width: w, height: h }, bounds));
  }

  function onKeyDown(e: KeyboardEvent) {
    const step = e.shiftKey ? 10 : 1;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const m = moves[e.key];
    if (!m) return;
    e.preventDefault();
    setCrop(clampRect({ ...crop, x: crop.x + m[0], y: crop.y + m[1] }, bounds));
  }

  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  const setField = (key: keyof Rect, value: string) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return;
    const next = { ...crop, [key]: n };
    setCrop(key === "width" || key === "height" ? withAspect(key === "height" && ratio ? { ...next, width: n * ratio } : next, ratio, bounds) : clampRect(next, bounds));
  };

  return (
    <>
    <div className="bg-surface-2 flex justify-center rounded-xl p-3">
      <div ref={frameRef} className="relative inline-block max-w-full touch-none select-none" onPointerMove={onPointerMove} onPointerUp={() => (drag.current = null)}>
        {children}
        <div className="pointer-events-none absolute inset-0 bg-black/45" style={{ clipPath: `polygon(0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${pct(crop.x, bounds.width)} ${pct(crop.y, bounds.height)}, ${pct(crop.x, bounds.width)} ${pct(crop.y + crop.height, bounds.height)}, ${pct(crop.x + crop.width, bounds.width)} ${pct(crop.y + crop.height, bounds.height)}, ${pct(crop.x + crop.width, bounds.width)} ${pct(crop.y, bounds.height)}, ${pct(crop.x, bounds.width)} ${pct(crop.y, bounds.height)})` }} />
        <div
          role="group"
          tabIndex={disabled ? -1 : 0}
          aria-label={format(t.cropFrame, { x: crop.x, y: crop.y, width: crop.width, height: crop.height })}
          aria-describedby={helpId}
          data-testid="crop-frame"
          onKeyDown={onKeyDown}
          onPointerDown={(e) => onPointerDown(e, "move")}
          className="focus-visible:ring-accent absolute cursor-move border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.5)] outline-none focus-visible:ring-4"
          style={{ left: pct(crop.x, bounds.width), top: pct(crop.y, bounds.height), width: pct(crop.width, bounds.width), height: pct(crop.height, bounds.height) }}
        >
          {(["nw", "ne", "sw", "se"] as const).map((h) => (
            <span
              key={h}
              aria-hidden="true"
              onPointerDown={(e) => onPointerDown(e, h)}
              className={`absolute size-5 rounded-full border-2 border-white bg-[var(--color-accent)] shadow ${h.includes("n") ? "-top-2.5" : "-bottom-2.5"} ${h.includes("w") ? "-left-2.5" : "-right-2.5"} ${h === "nw" || h === "se" ? "cursor-nwse-resize" : "cursor-nesw-resize"}`}
            />
          ))}
        </div>
      </div>
    </div>
    <p id={helpId} className="text-muted text-xs">
      {t.cropHelp}
    </p>

    <fieldset disabled={disabled}>
      <legend className="mb-2 text-sm font-semibold">{t.aspect}</legend>
      <div className="flex flex-wrap gap-2">
        {ASPECTS.map((a) => (
          <button
            key={a.id}
            type="button"
            aria-pressed={aspect === a.id}
            onClick={() => chooseAspect(a.id)}
            className={`btn min-h-9 px-3 text-sm transition-none ${aspect === a.id ? "btn-primary" : "btn-secondary"}`}
          >
            {a.id === "free" ? t.aspectFree : a.id === "original" ? t.aspectOriginal : a.id}
          </button>
        ))}
      </div>
    </fieldset>

    <fieldset disabled={disabled} className="flex flex-wrap gap-3">
      <legend className="sr-only">{t.cropNumbers}</legend>
      <NumberField label={t.x} value={String(crop.x)} onChange={(v) => setField("x", v)} unit="px" max={bounds.width} />
      <NumberField label={t.y} value={String(crop.y)} onChange={(v) => setField("y", v)} unit="px" max={bounds.height} />
      <NumberField label={t.width} value={String(crop.width)} onChange={(v) => setField("width", v)} unit="px" max={bounds.width} />
      <NumberField label={t.height} value={String(crop.height)} onChange={(v) => setField("height", v)} unit="px" max={bounds.height} />
    </fieldset>
    </>
  );
}
