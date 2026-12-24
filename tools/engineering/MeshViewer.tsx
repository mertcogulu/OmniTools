"use client";

/**
 * A small WebGL 1 viewer for triangle meshes: flat shading with two lights,
 * orbit by dragging or arrow keys, zoom by wheel, pinch or +/−, and a PNG
 * snapshot. Own code; no 3D library. Draws only when something changes.
 */
import { Camera, RotateCcw } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

export type UpAxis = "z" | "y";

export interface ViewerLabels {
  canvas: string;
  instructions: string;
  reset: string;
  snapshot: string;
  color: string;
  up: string;
  upZ: string;
  upY: string;
  noWebgl: string;
}

type M4 = Float32Array;
const m4 = (...v: number[]) => new Float32Array(v);
function mul(a: M4, b: M4): M4 {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r]! * b[c * 4]! + a[4 + r]! * b[c * 4 + 1]! + a[8 + r]! * b[c * 4 + 2]! + a[12 + r]! * b[c * 4 + 3]!;
  return o;
}
const perspective = (fov: number, aspect: number, near: number, far: number) => {
  const f = 1 / Math.tan(fov / 2);
  const nf = 1 / (near - far);
  return m4(f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0);
};
const rotX = (a: number) => m4(1, 0, 0, 0, 0, Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1);
const rotY = (a: number) => m4(Math.cos(a), 0, -Math.sin(a), 0, 0, 1, 0, 0, Math.sin(a), 0, Math.cos(a), 0, 0, 0, 0, 1);
const translate = (x: number, y: number, z: number) => m4(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1);
const scale1 = (s: number) => m4(s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1);

const VS = `attribute vec3 p;attribute vec3 n;attribute vec3 c;uniform mat4 mvp;uniform mat3 nm;varying vec3 vn;varying vec3 vc;
void main(){vn=nm*n;vc=c;gl_Position=mvp*vec4(p,1.0);}`;
const FS = `precision mediump float;varying vec3 vn;varying vec3 vc;
void main(){vec3 N=normalize(vn);if(!gl_FrontFacing)N=-N;
float k=max(dot(N,normalize(vec3(0.35,0.55,0.75))),0.0);float f=max(dot(N,normalize(vec3(-0.6,-0.2,0.4))),0.0);
gl_FragColor=vec4(min(vc*(0.38+0.6*k+0.22*f),vec3(1.0)),1.0);}`;

interface Prepared {
  pos: Float32Array;
  nrm: Float32Array;
  col: Float32Array;
  center: [number, number, number];
  radius: number;
  count: number;
}

/** Per-vertex arrays with face normals, plus the bounding sphere used to frame the model. */
function prepare(positions: Float32Array, colors: Float32Array | null, base: [number, number, number]): Prepared {
  const tris = Math.floor(positions.length / 9);
  const nrm = new Float32Array(tris * 9);
  const col = new Float32Array(tris * 9);
  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity,
    maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;
  for (let t = 0; t < tris; t++) {
    const o = t * 9;
    const ax = positions[o + 3]! - positions[o]!,
      ay = positions[o + 4]! - positions[o + 1]!,
      az = positions[o + 5]! - positions[o + 2]!;
    const bx = positions[o + 6]! - positions[o]!,
      by = positions[o + 7]! - positions[o + 1]!,
      bz = positions[o + 8]! - positions[o + 2]!;
    let nx = ay * bz - az * by,
      ny = az * bx - ax * bz,
      nz = ax * by - ay * bx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const r = colors ? colors[t * 3]! : base[0],
      g = colors ? colors[t * 3 + 1]! : base[1],
      b = colors ? colors[t * 3 + 2]! : base[2];
    for (let k = 0; k < 3; k++) {
      nrm[o + k * 3] = nx;
      nrm[o + k * 3 + 1] = ny;
      nrm[o + k * 3 + 2] = nz;
      col[o + k * 3] = r;
      col[o + k * 3 + 1] = g;
      col[o + k * 3 + 2] = b;
      const x = positions[o + k * 3]!,
        y = positions[o + k * 3 + 1]!,
        z = positions[o + k * 3 + 2]!;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
  }
  const center: [number, number, number] = tris ? [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2] : [0, 0, 0];
  const radius = tris ? Math.max(Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2, 1e-9) : 1;
  return { pos: positions, nrm, col, center, radius, count: tris * 3 };
}

const hexRgb = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
const DEFAULT_VIEW = { yaw: -0.6, pitch: 0.45, zoom: 1 };

export function MeshViewer({ positions, colors, labels, defaultUp, snapshotName, testId = "mesh-viewer" }: { positions: Float32Array; colors?: Float32Array | null; labels: ViewerLabels; defaultUp: UpAxis; snapshotName: string; testId?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [color, setColor] = useState("#8aa4c8");
  const [up, setUp] = useState<UpAxis>(defaultUp);
  const [noGl, setNoGl] = useState(false);
  const view = useRef({ ...DEFAULT_VIEW });
  const redraw = useRef<() => void>(() => {});
  const ids = { color: useId(), up: useId(), help: useId() };
  const useColors = !!colors && colors.length > 0;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext("webgl", { antialias: true, preserveDrawingBuffer: true });
    if (!gl) {
      queueMicrotask(() => setNoGl(true));
      return;
    }
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    gl.useProgram(prog);
    const data = prepare(positions, useColors ? colors! : null, hexRgb(color));
    const bind = (name: string, arr: Float32Array) => {
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, name);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
      return buf;
    };
    const bufs = [bind("p", data.pos), bind("n", data.nrm), bind("c", data.col)];
    const uMvp = gl.getUniformLocation(prog, "mvp");
    const uNm = gl.getUniformLocation(prog, "nm");
    gl.enable(gl.DEPTH_TEST);
    let frame = 0;
    const draw = () => {
      frame = 0;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.clearColor(0.95, 0.96, 0.97, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const v = view.current;
      const dist = 2.8 / v.zoom;
      const s = 1 / data.radius;
      // Model → unit sphere at the origin, with the chosen axis pointing up.
      let model = mul(scale1(s), translate(-data.center[0], -data.center[1], -data.center[2]));
      if (up === "z") model = mul(rotX(-Math.PI / 2), model);
      const rot = mul(rotX(v.pitch), rotY(v.yaw));
      const mv = mul(translate(0, 0, -dist), mul(rot, model));
      const mvp = mul(perspective(Math.PI / 4, w / h, Math.max(0.01, dist - 1.5), dist + 1.5), mv);
      gl.uniformMatrix4fv(uMvp, false, mvp);
      // The rotation part (uniform scale) works as the normal matrix.
      const nm = mul(rot, up === "z" ? rotX(-Math.PI / 2) : m4(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1));
      gl.uniformMatrix3fv(uNm, false, new Float32Array([nm[0]!, nm[1]!, nm[2]!, nm[4]!, nm[5]!, nm[6]!, nm[8]!, nm[9]!, nm[10]!]));
      gl.drawArrays(gl.TRIANGLES, 0, data.count);
    };
    redraw.current = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    draw();
    const ro = new ResizeObserver(() => redraw.current());
    ro.observe(canvas);
    // Wheel zoom must be able to cancel page scrolling.
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      view.current.zoom = Math.min(20, Math.max(0.2, view.current.zoom * Math.exp(-e.deltaY * 0.0015)));
      redraw.current();
    };
    canvas.addEventListener("wheel", wheel, { passive: false });
    return () => {
      ro.disconnect();
      canvas.removeEventListener("wheel", wheel);
      if (frame) cancelAnimationFrame(frame);
      bufs.forEach((b) => gl.deleteBuffer(b));
      gl.deleteProgram(prog);
      redraw.current = () => {};
    };
  }, [positions, colors, useColors, color, up]);

  // Pointer orbit (one finger or mouse) and pinch zoom (two fingers).
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const onPointerDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const ps = pointers.current;
    const prev = ps.get(e.pointerId);
    if (!prev) return;
    const v = view.current;
    if (ps.size === 1) {
      v.yaw += (e.clientX - prev.x) * 0.01;
      v.pitch = Math.max(-1.55, Math.min(1.55, v.pitch + (e.clientY - prev.y) * 0.01));
    } else if (ps.size === 2) {
      const other = [...ps.entries()].find(([id]) => id !== e.pointerId)![1];
      const before = Math.hypot(prev.x - other.x, prev.y - other.y);
      const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      if (before > 0) v.zoom = Math.min(20, Math.max(0.2, v.zoom * (after / before)));
    }
    ps.set(e.pointerId, { x: e.clientX, y: e.clientY });
    redraw.current();
  };
  const onPointerUp = (e: React.PointerEvent) => pointers.current.delete(e.pointerId);
  const onKeyDown = (e: React.KeyboardEvent) => {
    const v = view.current;
    const step = e.shiftKey ? 0.4 : 0.12;
    if (e.key === "ArrowLeft") v.yaw -= step;
    else if (e.key === "ArrowRight") v.yaw += step;
    else if (e.key === "ArrowUp") v.pitch = Math.max(-1.55, v.pitch - step);
    else if (e.key === "ArrowDown") v.pitch = Math.min(1.55, v.pitch + step);
    else if (e.key === "+" || e.key === "=") v.zoom = Math.min(20, v.zoom * 1.15);
    else if (e.key === "-" || e.key === "_") v.zoom = Math.max(0.2, v.zoom / 1.15);
    else if (e.key === "0") Object.assign(v, DEFAULT_VIEW);
    else return;
    e.preventDefault();
    redraw.current();
  };
  const reset = () => {
    Object.assign(view.current, DEFAULT_VIEW);
    redraw.current();
  };
  const snapshot = () => {
    canvasRef.current?.toBlob((b) => {
      if (!b) return;
      const url = URL.createObjectURL(b);
      const a = document.createElement("a");
      a.href = url;
      a.download = snapshotName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, "image/png");
  };

  if (noGl)
    return (
      <p role="alert" className="text-danger text-sm" data-testid="viewer-no-webgl">
        {labels.noWebgl}
      </p>
    );
  return (
    <div className="space-y-3">
      <canvas
        ref={canvasRef}
        className="block aspect-[4/3] w-full cursor-grab touch-none rounded-lg border border-[var(--color-border)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] active:cursor-grabbing"
        tabIndex={0}
        role="img"
        aria-label={labels.canvas}
        aria-describedby={ids.help}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
        data-testid={testId}
      />
      <p id={ids.help} className="text-muted text-xs">
        {labels.instructions}
      </p>
      <div className="flex flex-wrap items-end gap-3">
        {!useColors && (
          <div>
            <label htmlFor={ids.color} className="block text-sm font-semibold">
              {labels.color}
            </label>
            <input id={ids.color} type="color" className="mt-1 h-10 w-16 cursor-pointer rounded border border-[var(--color-border)]" value={color} onChange={(e) => setColor(e.target.value)} data-testid="viewer-color" />
          </div>
        )}
        <div>
          <label htmlFor={ids.up} className="block text-sm font-semibold">
            {labels.up}
          </label>
          <select id={ids.up} className="input mt-1" value={up} onChange={(e) => setUp(e.target.value as UpAxis)} data-testid="viewer-up">
            <option value="z">{labels.upZ}</option>
            <option value="y">{labels.upY}</option>
          </select>
        </div>
        <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" onClick={reset} data-testid="viewer-reset">
          <RotateCcw size={16} aria-hidden="true" /> {labels.reset}
        </button>
        <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" onClick={snapshot} data-testid="viewer-snapshot">
          <Camera size={16} aria-hidden="true" /> {labels.snapshot}
        </button>
      </div>
    </div>
  );
}
