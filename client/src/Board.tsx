import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as RPointerEvent } from "react";
import { io } from "socket.io-client";
import type { Socket } from "socket.io-client";
import { API_URL } from "./api";
import type { Room, User } from "./api";

type Pt = [number, number];
type Tool = "pen" | "eraser";
type Stroke = { userId: string; group?: string; tool: Tool; color: string; size: number; points: Pt[] };
type Peer = { id: string; username: string };
type Cursor = { username: string; x: number; y: number; t: number };

const COLORS = [
  "#111827", "#6b7280", "#92400e", "#ef4444", "#f97316", "#f59e0b", "#eab308", "#84cc16",
  "#22c55e", "#14b8a6", "#06b6d4", "#3b82f6", "#6366f1", "#a855f7", "#ec4899", "#f43f5e",
];
const RATIO = 16 / 10;
const clamp = (n: number) => Math.min(1, Math.max(0, n));

function paint(ctx: CanvasRenderingContext2D, W: number, H: number, s: Stroke) {
  ctx.save();
  ctx.globalCompositeOperation = s.tool === "eraser" ? "destination-out" : "source-over";
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(1, (s.size * W) / 1000);
  const p = s.points;
  if (p.length === 1) {
    ctx.beginPath();
    ctx.arc(p[0][0] * W, p[0][1] * H, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(p[0][0] * W, p[0][1] * H);
    for (let i = 1; i < p.length; i++) ctx.lineTo(p[i][0] * W, p[i][1] * H);
    ctx.stroke();
  }
  ctx.restore();
}

export default function Board({ room, user, onLeave }: { room: Room; user: User; onLeave: () => void }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const socketRef = useRef<Socket | null>(null);
  const strokes = useRef<Stroke[]>([]);
  const dims = useRef({ W: 0, H: 0 });
  const drawing = useRef<{ buf: Pt[]; fresh: number; last: number; group: string } | null>(null);
  const lastCursor = useRef(0);
  const leaveRef = useRef(onLeave);
  leaveRef.current = onLeave;

  const [size, setSize] = useState({ w: 0, h: 0 });
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState(COLORS[0]);
  const [width, setWidth] = useState(6);
  const [peers, setPeers] = useState<Peer[]>([]);
  const [cursors, setCursors] = useState<Record<string, Cursor>>({});
  const [isOwner, setIsOwner] = useState(false);
  const [status, setStatus] = useState("Bağlanıyor…");

  const ctx = () => canvasRef.current?.getContext("2d") ?? null;

  const redraw = useCallback(() => {
    const c = ctx();
    if (!c) return;
    const { W, H } = dims.current;
    c.clearRect(0, 0, W, H);
    for (const s of strokes.current) paint(c, W, H, s);
  }, []);

  // Tuvali kapsayıcıya sığdır (16:10), keskin görünmesi için ekran yoğunluğunu kullan
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const fit = () => {
      const W = Math.floor(Math.min(el.clientWidth - 24, (el.clientHeight - 24) * RATIO)); // 24 = kenar boşlukları
      const H = Math.floor(W / RATIO);
      const dpr = window.devicePixelRatio || 1;
      const cv = canvasRef.current!;
      cv.width = W * dpr;
      cv.height = H * dpr;
      cv.getContext("2d")!.setTransform(dpr, 0, 0, dpr, 0, 0);
      dims.current = { W, H };
      setSize({ w: W, h: H });
      redraw();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [redraw]);

  useEffect(() => {
    const socket = io(API_URL, { transports: ["websocket"], withCredentials: true });
    socketRef.current = socket;
    const join = () =>
      socket.emit("room:join", { roomId: room.id }, (r: { ok: boolean; error?: string; isOwner?: boolean; users?: Peer[]; strokes?: Stroke[] }) => {
        if (!r?.ok) return setStatus(r?.error ?? "Odaya girilemedi");
        strokes.current = r.strokes ?? [];
        setPeers(r.users ?? []);
        setIsOwner(!!r.isOwner);
        setStatus("");
        redraw();
      });
    socket.on("connect", join);
    socket.on("connect_error", () => setStatus("Bağlantı kurulamıyor…"));
    socket.on("disconnect", () => setStatus("Bağlantı koptu, yeniden bağlanılıyor…"));
    socket.on("stroke:add", (s: Stroke) => {
      strokes.current.push(s);
      const c = ctx();
      if (c) paint(c, dims.current.W, dims.current.H, s);
    });
    socket.on("board:clear", () => {
      strokes.current = [];
      redraw();
    });
    socket.on("stroke:remove", (m: { group: string; userId: string }) => {
      strokes.current = strokes.current.filter((s) => !(s.group === m.group && s.userId === m.userId));
      redraw();
    });
    socket.on("presence", (list: Peer[]) => setPeers(list));
    socket.on("cursor:move", (c: { userId: string; username: string; x: number; y: number }) =>
      setCursors((prev) => ({ ...prev, [c.userId]: { username: c.username, x: c.x, y: c.y, t: Date.now() } }))
    );
    socket.on("room:closed", () => {
      alert("Oda sahibi odayı sildi.");
      leaveRef.current();
    });
    const sweep = setInterval(
      () =>
        setCursors((prev) => {
          const now = Date.now();
          const next = Object.fromEntries(Object.entries(prev).filter(([, c]) => now - c.t < 3000));
          return Object.keys(next).length === Object.keys(prev).length ? prev : next;
        }),
      1000
    );
    return () => {
      clearInterval(sweep);
      socket.disconnect();
    };
  }, [room.id, redraw]);

  const undo = () => socketRef.current?.emit("stroke:undo", { roomId: room.id });

  // Ctrl+Z (Mac'te Cmd+Z): son çizimini geri al
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        socketRef.current?.emit("stroke:undo", { roomId: room.id });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [room.id]);

  const pos = (e: RPointerEvent): Pt => {
    const r = canvasRef.current!.getBoundingClientRect();
    return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)];
  };

  // Biriken noktaları sunucuya yolla; bir sonraki parça kaldığı noktadan başlar (çizgi kopmaz)
  const flush = () => {
    const d = drawing.current;
    if (!d || d.fresh === 0) return;
    const chunk = d.buf;
    const s: Stroke = { userId: user.id, group: d.group, tool, color, size: width, points: chunk };
    strokes.current.push(s);
    socketRef.current?.emit("stroke:add", { roomId: room.id, group: d.group, stroke: { tool, color, size: width, points: chunk } });
    d.buf = [chunk[chunk.length - 1]];
    d.fresh = 0;
    d.last = performance.now();
  };

  const down = (e: RPointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = pos(e);
    drawing.current = { buf: [p], fresh: 1, last: performance.now(), group: crypto.randomUUID() };
    const c = ctx();
    if (c) paint(c, dims.current.W, dims.current.H, { userId: user.id, tool, color, size: width, points: [p] });
  };

  const move = (e: RPointerEvent) => {
    const p = pos(e);
    const now = performance.now();
    if (now - lastCursor.current > 50) {
      lastCursor.current = now;
      socketRef.current?.emit("cursor:move", { roomId: room.id, x: p[0], y: p[1] });
    }
    const d = drawing.current;
    if (!d) return;
    const prev = d.buf[d.buf.length - 1];
    d.buf.push(p);
    d.fresh++;
    const c = ctx();
    if (c) paint(c, dims.current.W, dims.current.H, { userId: user.id, tool, color, size: width, points: [prev, p] });
    if (d.buf.length >= 250 || now - d.last > 80) flush();
  };

  const up = () => {
    flush();
    drawing.current = null;
  };

  const clearBoard = () => {
    if (confirm("Tahtadaki her şey herkes için silinsin mi?")) socketRef.current?.emit("board:clear", { roomId: room.id });
  };

  return (
    <div className="board">
      <header className="top">
        <button onClick={onLeave}>← Odalar</button>
        <strong className="grow">{room.name}</strong>
        <span className="peers">
          {peers.map((p) => (
            <span key={p.id} className={"chip" + (p.id === user.id ? " me" : "")}>
              {p.username}
            </span>
          ))}
        </span>
      </header>
      {status && (
        <p className="notice" role="status">
          {status}
        </p>
      )}
      <div className="stage" ref={wrapRef}>
        <div className="sheet" style={{ width: size.w, height: size.h }}>
          <canvas
            ref={canvasRef}
            style={{ width: size.w, height: size.h }}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            aria-label="Çizim alanı"
          />
          {Object.entries(cursors).map(([id, c]) => (
            <span key={id} className="cursor" style={{ left: c.x * 100 + "%", top: c.y * 100 + "%" }}>
              {c.username}
            </span>
          ))}
        </div>
      </div>
      <footer className="toolbar">
        <div className="group">
          <button className={"tool" + (tool === "pen" ? " on" : "")} onClick={() => setTool("pen")} title="Kalem">
            <span aria-hidden>✏️</span>
            <span className="lbl">Kalem</span>
          </button>
          <button className={"tool" + (tool === "eraser" ? " on" : "")} onClick={() => setTool("eraser")} title="Silgi">
            <span aria-hidden>🧽</span>
            <span className="lbl">Silgi</span>
          </button>
          <button className="tool" onClick={undo} title="Geri al (Ctrl+Z)">
            <span aria-hidden>↩️</span>
            <span className="lbl">Geri al</span>
          </button>
        </div>
        <div className="group colors">
          {COLORS.map((c) => (
            <button
              key={c}
              className={"swatch" + (c === color && tool === "pen" ? " on" : "")}
              style={{ background: c }}
              aria-label={"Renk " + c}
              onClick={() => {
                setColor(c);
                setTool("pen");
              }}
            />
          ))}
          <input type="color" value={color} aria-label="Özel renk" title="Özel renk" onChange={(e) => { setColor(e.target.value); setTool("pen"); }} />
        </div>
        <div className="group">
          <label className="size" title="Kalınlık">
            <span className="brush">
              <i style={{ width: Math.max(4, width), height: Math.max(4, width), background: tool === "pen" ? color : "#fff" }} />
            </span>
            <input type="range" min={2} max={40} value={width} aria-label="Kalınlık" onChange={(e) => setWidth(Number(e.target.value))} />
          </label>
          {isOwner && (
            <button className="tool danger" onClick={clearBoard} title="Tahtayı temizle">
              <span aria-hidden>🗑️</span>
              <span className="lbl">Temizle</span>
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
