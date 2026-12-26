"use client";

/**
 * Areas to blur or pixelate, drawn on the image: drag on the picture to draw
 * one, drag an area to move it or its corners to resize it. Every area can be
 * focused and moved with the arrow keys (Alt+arrows change its size); "Add
 * area" places one without a mouse. Each area previews the effect: blur with a
 * CSS backdrop filter, pixelate with a small canvas drawn up without smoothing.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Eraser, Plus, Trash2 } from "lucide-react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import { NumberField } from "./CropFrame";
import { clampRect, dragRect, rectBetween, type Rect, type RectHandle, type Size } from "./geometry";

type Drag = { kind: "draw"; x: number; y: number } | { kind: RectHandle; index: number; x: number; y: number; start: Rect };

export function AreaEditor({
  url,
  bounds,
  areas,
  setAreas,
  effect,
  amount,
  disabled,
  helpId,
}: {
  url: string;
  bounds: Size;
  areas: Rect[];
  setAreas: (areas: Rect[]) => void;
  effect: "blur" | "pixelate";
  amount: number;
  disabled: boolean;
  helpId: string;
}) {
  const { common } = useI18n();
  const t = common.imageTool;
  const frameRef = useRef<HTMLDivElement>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  /** The element of area `i`, to focus it. */
  const areaElement = (i: number) => frameRef.current?.querySelectorAll<HTMLElement>("[data-area]")[i];
  const drag = useRef<Drag | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [draft, setDraft] = useState<Rect | null>(null);
  const [shownWidth, setShownWidth] = useState(0);
  // A new object for every request, so adding an area again at the same index focuses it again.
  const [focusNext, setFocusNext] = useState<{ index: number } | null>(null);
  const sel = selected !== null && selected < areas.length ? selected : null;

  useEffect(() => {
    if (!img) return;
    const observer = new ResizeObserver(() => setShownWidth(img.getBoundingClientRect().width));
    observer.observe(img);
    return () => observer.disconnect();
  }, [img]);

  useEffect(() => {
    if (focusNext === null) return;
    areaElement(focusNext.index)?.focus();
  }, [focusNext]);

  /** A pointer position in image pixels. */
  const point = (e: ReactPointerEvent) => {
    const box = frameRef.current!.getBoundingClientRect();
    const scale = bounds.width / box.width;
    return { x: (e.clientX - box.left) * scale, y: (e.clientY - box.top) * scale };
  };

  function onSurfacePointerDown(e: ReactPointerEvent) {
    if (disabled || e.button !== 0 || !frameRef.current) return;
    e.preventDefault();
    frameRef.current.setPointerCapture(e.pointerId);
    drag.current = { kind: "draw", ...point(e) };
    setSelected(null);
  }

  function onAreaPointerDown(e: ReactPointerEvent, index: number, kind: RectHandle) {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = { kind, index, start: areas[index]!, ...point(e) };
    setSelected(index);
    areaElement(index)?.focus({ preventScroll: true });
  }

  function onMove(e: ReactPointerEvent) {
    const d = drag.current;
    if (!d) return;
    const p = point(e);
    if (d.kind === "draw") setDraft(rectBetween(d.x, d.y, p.x, p.y, bounds));
    else setAreas(areas.map((a, i) => (i === d.index ? dragRect(d.start, d.kind, p.x - d.x, p.y - d.y, bounds) : a)));
  }

  function endDrag() {
    const d = drag.current;
    drag.current = null;
    if (d?.kind !== "draw") return;
    // A click without a drag only clears the selection; an area needs a few pixels on screen.
    const min = (4 * bounds.width) / Math.max(1, shownWidth);
    if (draft && draft.width >= min && draft.height >= min) {
      setAreas([...areas, draft]);
      setSelected(areas.length);
    }
    setDraft(null);
  }

  function add() {
    const w = Math.max(1, Math.round(bounds.width / 4));
    const h = Math.max(1, Math.round(bounds.height / 4));
    setAreas([...areas, clampRect({ x: (bounds.width - w) / 2, y: (bounds.height - h) / 2, width: w, height: h }, bounds)]);
    setSelected(areas.length);
    setFocusNext({ index: areas.length });
  }

  function remove(index: number) {
    setAreas(areas.filter((_, i) => i !== index));
    setSelected(null);
  }

  function onKeyDown(e: KeyboardEvent, index: number) {
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      remove(index);
      return;
    }
    const step = e.shiftKey ? 10 : 1;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const m = moves[e.key];
    if (!m) return;
    e.preventDefault();
    setAreas(areas.map((a, i) => (i === index ? dragRect(a, e.altKey ? "se" : "move", m[0], m[1], bounds) : a)));
  }

  const setField = (key: keyof Rect, value: string) => {
    const n = Number(value);
    if (sel === null || !Number.isFinite(n)) return;
    setAreas(areas.map((a, i) => (i === sel ? clampRect({ ...a, [key]: n }, bounds) : a)));
  };

  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  const place = (r: Rect) => ({ left: pct(r.x, bounds.width), top: pct(r.y, bounds.height), width: pct(r.width, bounds.width), height: pct(r.height, bounds.height) });
  // The same strength as the thumbnails' preview, scaled to the picture on screen.
  const blurPx = shownWidth ? ((amount / 1.7) * shownWidth) / bounds.width : 0;
  const current = sel !== null ? areas[sel]! : null;

  return (
    <div className="space-y-3">
      <div className="bg-surface-2 flex justify-center rounded-xl p-3">
        <div
          ref={frameRef}
          className="relative inline-block max-w-full cursor-crosshair touch-none select-none overflow-hidden"
          onPointerDown={onSurfacePointerDown}
          onPointerMove={onMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          data-testid="area-surface"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- local blob: preview */}
          <img ref={setImg} src={url} alt="" draggable={false} className="block max-h-[60vh] max-w-full" />
          {areas.map((a, i) => (
            <div
              key={i}
              data-area={i}
              role="group"
              tabIndex={disabled ? -1 : 0}
              aria-label={format(t.areaLabel, { n: i + 1, x: a.x, y: a.y, width: a.width, height: a.height })}
              aria-describedby={helpId}
              data-testid="area"
              onFocus={() => setSelected(i)}
              onKeyDown={(e) => onKeyDown(e, i)}
              onPointerDown={(e) => onAreaPointerDown(e, i, ((e.target as HTMLElement).dataset.handle as RectHandle | undefined) ?? "move")}
              className={`focus-visible:ring-accent absolute cursor-move overflow-visible outline-none focus-visible:ring-4 ${sel === i ? "border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.6)]" : "border border-dashed border-white/90 shadow-[0_0_0_1px_rgba(0,0,0,0.4)]"}`}
              style={{ ...place(a), ...(effect === "blur" ? { backdropFilter: `blur(${blurPx}px)`, WebkitBackdropFilter: `blur(${blurPx}px)` } : {}) }}
            >
              {effect === "pixelate" && <PixelPreview img={img} area={a} size={amount} />}
              {sel === i &&
                (["nw", "ne", "sw", "se"] as const).map((h) => (
                  <span
                    key={h}
                    aria-hidden="true"
                    data-handle={h}
                    className={`absolute size-5 rounded-full border-2 border-white bg-[var(--color-accent)] shadow ${h.includes("n") ? "-top-2.5" : "-bottom-2.5"} ${h.includes("w") ? "-left-2.5" : "-right-2.5"} ${h === "nw" || h === "se" ? "cursor-nwse-resize" : "cursor-nesw-resize"}`}
                  />
                ))}
            </div>
          ))}
          {draft && <div className="border-accent pointer-events-none absolute border-2 border-dashed bg-black/20" style={place(draft)} />}
        </div>
      </div>
      <p id={helpId} className="text-muted text-xs">
        {t.areasHelp}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-secondary min-h-10 text-sm" onClick={add} disabled={disabled} data-testid="area-add">
          <Plus size={16} aria-hidden="true" /> {t.addArea}
        </button>
        <button type="button" className="btn btn-ghost min-h-10 text-sm" onClick={() => sel !== null && remove(sel)} disabled={disabled || sel === null} data-testid="area-remove">
          <Trash2 size={16} aria-hidden="true" /> {t.removeArea}
        </button>
        <button type="button" className="btn btn-ghost min-h-10 text-sm" onClick={() => (setAreas([]), setSelected(null))} disabled={disabled || !areas.length} data-testid="area-clear">
          <Eraser size={16} aria-hidden="true" /> {t.clearAreas}
        </button>
        <p className="text-muted ml-auto text-sm" role="status" data-testid="area-count">
          {format(t.areaCount, { count: areas.length })}
        </p>
      </div>
      {current && (
        <fieldset disabled={disabled} className="flex flex-wrap gap-3">
          <legend className="sr-only">{format(t.areaNumbers, { n: sel! + 1 })}</legend>
          <NumberField label={t.x} value={String(current.x)} onChange={(v) => setField("x", v)} unit="px" max={bounds.width} />
          <NumberField label={t.y} value={String(current.y)} onChange={(v) => setField("y", v)} unit="px" max={bounds.height} />
          <NumberField label={t.width} value={String(current.width)} onChange={(v) => setField("width", v)} unit="px" max={bounds.width} />
          <NumberField label={t.height} value={String(current.height)} onChange={(v) => setField("height", v)} unit="px" max={bounds.height} />
        </fieldset>
      )}
    </div>
  );
}

/** The area drawn small (one pixel per block) and shown stretched without smoothing. */
function PixelPreview({ img, area, size }: { img: HTMLImageElement | null; area: Rect; size: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const image = img;
    if (!image) return;
    if (image.complete && image.naturalWidth) {
      queueMicrotask(() => setLoaded(true));
      return;
    }
    const done = () => setLoaded(true);
    image.addEventListener("load", done);
    return () => image.removeEventListener("load", done);
  }, [img]);
  useEffect(() => {
    const canvas = ref.current;
    const image = img;
    if (!canvas || !image || !loaded) return;
    canvas.width = Math.max(1, Math.ceil(area.width / size));
    canvas.height = Math.max(1, Math.ceil(area.height / size));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, area.x, area.y, area.width, area.height, 0, 0, canvas.width, canvas.height);
  }, [img, loaded, area.x, area.y, area.width, area.height, size]);
  return <canvas ref={ref} aria-hidden="true" className="pointer-events-none absolute inset-0 size-full" style={{ imageRendering: "pixelated" }} />;
}
