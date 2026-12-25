// Adım 7: React istemcisi (giriş, lobi, canlı tahta, PWA). Kullanım: server klasöründe `node kurulum6.mjs`
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execSync } from "node:child_process";

if (!fs.existsSync("src/sockets/index.ts") || !fs.existsSync("../docker-compose.yml")) {
  console.error("HATA: Bu dosyayı `server` klasöründe çalıştır ve önce kurulum5.mjs'in çalıştığından emin ol.");
  process.exit(1);
}

const CLIENT = path.join("..", "client");

const files = {
  "package.json": JSON.stringify(
    {
      name: "client",
      private: true,
      version: "1.0.0",
      type: "module",
      scripts: {
        dev: "vite",
        build: "tsc --noEmit && vite build",
        preview: "vite preview --port 5173 --strictPort",
      },
    },
    null,
    2
  ),

  "tsconfig.json": JSON.stringify(
    {
      compilerOptions: {
        target: "ES2022",
        lib: ["ES2022", "DOM", "DOM.Iterable"],
        module: "ESNext",
        moduleResolution: "Bundler",
        jsx: "react-jsx",
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        isolatedModules: true,
        types: ["vite/client", "node"],
      },
      include: ["src", "vite.config.ts"],
    },
    null,
    2
  ),

  ".env.example": "# Sunucu adresi (üretimde https://api.siteadin.com gibi)\nVITE_API_URL=http://localhost:4000\n",

  "index.html": `<!doctype html>
<html lang="tr">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="theme-color" content="#0f172a" />
    <meta name="referrer" content="no-referrer" />
    <link rel="icon" href="/icon-192.png" />
    <link rel="apple-touch-icon" href="/icon-192.png" />
    <title>Canlı Beyaz Tahta</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`,

  "vite.config.ts": `import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const api = env.VITE_API_URL || "http://localhost:4000";
  const ws = api.replace(/^http/, "ws");

  // Üretim derlemesine sıkı İçerik Güvenlik Politikası (CSP) eklenir: sadece kendi script'imiz çalışır
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self' " + api + " " + ws,
    "manifest-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");

  return {
    server: { port: 5173, strictPort: true }, // sunucu CORS ayarı 5173'e göre; port değişemez
    plugins: [
      react(),
      {
        name: "csp",
        apply: "build",
        transformIndexHtml: (html: string) =>
          html.replace(
            '<meta charset="UTF-8" />',
            '<meta charset="UTF-8" />\\n    <meta http-equiv="Content-Security-Policy" content="' + csp + '" />'
          ),
      },
      VitePWA({
        registerType: "autoUpdate",
        manifest: {
          name: "Canlı Beyaz Tahta",
          short_name: "Tahta",
          lang: "tr",
          description: "Arkadaşlarınla aynı anda çizebileceğin canlı beyaz tahta",
          display: "standalone",
          orientation: "any",
          background_color: "#0f172a",
          theme_color: "#0f172a",
          start_url: "/",
          icons: [
            { src: "icon-192.png", sizes: "192x192", type: "image/png" },
            { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" },
          ],
        },
        workbox: {
          navigateFallback: "/index.html",
          globPatterns: ["**/*.{js,css,html,png}"], // sadece arayüz dosyaları önbelleğe alınır, API asla
        },
      }),
    ],
  };
});
`,

  "src/main.tsx": `import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
`,

  "src/api.ts": `export const API_URL: string = import.meta.env.VITE_API_URL || "http://localhost:4000";

export type User = { id: string; username: string; email: string };
export type Room = { id: string; name: string; ownerId: string; createdAt: string; hasPassword: boolean };

export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: { field: string; message: string }[]) {
    super(message);
  }
}

// CSRF tokeni sadece bellekte tutulur (localStorage'a yazılmaz); oturum çerezi HttpOnly olduğu için JS göremez
let csrfToken = "";
export const setCsrf = (t: string) => {
  csrfToken = t;
};

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (csrfToken) headers["X-CSRF-Token"] = csrfToken;
  let res: Response;
  try {
    res = await fetch(API_URL + "/api" + path, {
      method,
      headers,
      credentials: "include",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Sunucuya ulaşılamıyor");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error ?? "Bir hata oluştu", data?.details);
  return data as T;
}

export const api = {
  me: () => request<{ user: User; csrfToken: string }>("GET", "/auth/me"),
  register: (b: { email: string; username: string; password: string }) => request<{ user: User }>("POST", "/auth/register", b),
  login: (b: { email: string; password: string }) => request<{ user: User; csrfToken: string }>("POST", "/auth/login", b),
  logout: () => request<{ ok: true }>("POST", "/auth/logout"),
  rooms: () => request<{ rooms: Room[] }>("GET", "/rooms"),
  createRoom: (b: { name: string; password?: string }) => request<{ room: Room }>("POST", "/rooms", b),
  joinRoom: (id: string, password?: string) =>
    request<{ room: Room }>("POST", "/rooms/" + id + "/join", password ? { password } : {}),
  deleteRoom: (id: string) => request<{ ok: true }>("DELETE", "/rooms/" + id),
};
`,

  "src/App.tsx": `import { useEffect, useState } from "react";
import { api, setCsrf } from "./api";
import type { Room, User } from "./api";
import AuthForm from "./AuthForm";
import Lobby from "./Lobby";
import Board from "./Board";

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [room, setRoom] = useState<Room | null>(null);

  useEffect(() => {
    api
      .me()
      .then((r) => {
        setCsrf(r.csrfToken);
        setUser(r.user);
      })
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);

  async function logout() {
    try {
      await api.logout();
    } catch {
      /* oturum zaten kapanmış olabilir */
    }
    setCsrf("");
    setRoom(null);
    setUser(null);
  }

  if (!ready) return <div className="center muted">Yükleniyor…</div>;
  if (!user) {
    return (
      <AuthForm
        onAuth={(u, csrf) => {
          setCsrf(csrf);
          setUser(u);
        }}
      />
    );
  }
  if (room) return <Board room={room} user={user} onLeave={() => setRoom(null)} />;
  return <Lobby user={user} onEnter={setRoom} onLogout={logout} />;
}
`,

  "src/AuthForm.tsx": `import { useState } from "react";
import type { FormEvent } from "react";
import { api, ApiError } from "./api";
import type { User } from "./api";

export default function AuthForm({ onAuth }: { onAuth: (u: User, csrf: string) => void }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors([]);
    try {
      if (mode === "register") await api.register({ email, username, password });
      const r = await api.login({ email, password });
      onAuth(r.user, r.csrfToken);
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.details?.length ? err.details.map((d) => d.message) : [err.message]);
      else setErrors(["Beklenmeyen bir hata oluştu"]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="center">
      <form className="card auth" onSubmit={submit}>
        <h1>Canlı Beyaz Tahta</h1>
        <p className="muted">{mode === "login" ? "Hesabınla giriş yap" : "Yeni hesap oluştur"}</p>
        <label>
          E-posta
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required maxLength={254} />
        </label>
        {mode === "register" && (
          <label>
            Kullanıcı adı
            <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required minLength={3} maxLength={20} />
          </label>
        )}
        <label>
          Parola {mode === "register" && <span className="muted">(en az 12 karakter)</span>}
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            required
            maxLength={128}
          />
        </label>
        {errors.length > 0 && (
          <ul className="errors" role="alert">
            {errors.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        )}
        <button className="primary" disabled={busy}>
          {busy ? "Bekle…" : mode === "login" ? "Giriş yap" : "Kayıt ol"}
        </button>
        <button
          type="button"
          className="link"
          onClick={() => {
            setMode(mode === "login" ? "register" : "login");
            setErrors([]);
          }}
        >
          {mode === "login" ? "Hesabın yok mu? Kayıt ol" : "Zaten hesabın var mı? Giriş yap"}
        </button>
      </form>
    </main>
  );
}
`,

  "src/Lobby.tsx": `import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { api, ApiError } from "./api";
import type { Room, User } from "./api";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export default function Lobby({ user, onEnter, onLogout }: { user: User; onEnter: (r: Room) => void; onLogout: () => void }) {
  const [rooms, setRooms] = useState<Room[]>([]);
  const [name, setName] = useState("");
  const [roomPass, setRoomPass] = useState("");
  const [joinText, setJoinText] = useState(() => new URLSearchParams(location.search).get("oda") ?? "");
  const [joinPass, setJoinPass] = useState("");
  const [msg, setMsg] = useState("");

  const load = () =>
    api
      .rooms()
      .then((r) => setRooms(r.rooms))
      .catch((e) => setMsg(e.message));
  useEffect(() => {
    load();
  }, []);

  async function run(fn: () => Promise<void>) {
    setMsg("");
    try {
      await fn();
    } catch (e) {
      setMsg(e instanceof ApiError ? (e.details?.[0]?.message ?? e.message) : "Beklenmeyen hata");
    }
  }

  const create = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      const r = await api.createRoom({ name, password: roomPass || undefined });
      onEnter(r.room);
    });
  };

  const join = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      const id = joinText.match(UUID)?.[0];
      if (!id) throw new ApiError(0, "Geçerli bir oda linki veya kodu gir");
      const r = await api.joinRoom(id, joinPass || undefined);
      history.replaceState(null, "", "/");
      onEnter(r.room);
    });
  };

  const remove = (r: Room) => {
    if (!confirm('"' + r.name + '" odası silinsin mi?')) return;
    run(async () => {
      await api.deleteRoom(r.id);
      await load();
    });
  };

  const copy = (r: Room) =>
    run(async () => {
      await navigator.clipboard.writeText(location.origin + "/?oda=" + r.id);
      setMsg("Davet linki kopyalandı" + (r.hasPassword ? " (oda parolasını ayrıca ilet)" : ""));
    });

  return (
    <main className="page">
      <header className="top">
        <h1>Canlı Beyaz Tahta</h1>
        <span className="muted">@{user.username}</span>
        <button onClick={onLogout}>Çıkış</button>
      </header>
      {msg && (
        <p className="notice" role="status">
          {msg}
        </p>
      )}
      <div className="grid">
        <section className="card">
          <h2>Odalarım</h2>
          {rooms.length === 0 && <p className="muted">Henüz odan yok. Sağdan oluştur.</p>}
          <ul className="rooms">
            {rooms.map((r) => (
              <li key={r.id}>
                <span className="grow">
                  {r.name} {r.hasPassword && <span title="Parolalı">🔒</span>}
                </span>
                <button className="primary" onClick={() => onEnter(r)}>
                  Aç
                </button>
                <button onClick={() => copy(r)}>Davet</button>
                {r.ownerId === user.id && <button onClick={() => remove(r)}>Sil</button>}
              </li>
            ))}
          </ul>
        </section>
        <div className="stack">
          <form className="card" onSubmit={create}>
            <h2>Yeni oda</h2>
            <input placeholder="Oda adı" value={name} onChange={(e) => setName(e.target.value)} required maxLength={50} />
            <input type="password" placeholder="Oda parolası (isteğe bağlı)" value={roomPass} onChange={(e) => setRoomPass(e.target.value)} minLength={4} maxLength={128} autoComplete="off" />
            <button className="primary">Oluştur</button>
          </form>
          <form className="card" onSubmit={join}>
            <h2>Odaya katıl</h2>
            <input placeholder="Davet linki veya oda kodu" value={joinText} onChange={(e) => setJoinText(e.target.value)} required />
            <input type="password" placeholder="Oda parolası (varsa)" value={joinPass} onChange={(e) => setJoinPass(e.target.value)} maxLength={128} autoComplete="off" />
            <button className="primary">Katıl</button>
          </form>
        </div>
      </div>
    </main>
  );
}
`,

  "src/Board.tsx": `import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as RPointerEvent } from "react";
import { io } from "socket.io-client";
import type { Socket } from "socket.io-client";
import { API_URL } from "./api";
import type { Room, User } from "./api";

type Pt = [number, number];
type Tool = "pen" | "eraser";
type Stroke = { userId: string; tool: Tool; color: string; size: number; points: Pt[] };
type Peer = { id: string; username: string };
type Cursor = { username: string; x: number; y: number; t: number };

const COLORS = ["#111827", "#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#a855f7", "#ec4899"];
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
  const drawing = useRef<{ buf: Pt[]; fresh: number; last: number } | null>(null);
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

  const pos = (e: RPointerEvent): Pt => {
    const r = canvasRef.current!.getBoundingClientRect();
    return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)];
  };

  // Biriken noktaları sunucuya yolla; bir sonraki parça kaldığı noktadan başlar (çizgi kopmaz)
  const flush = () => {
    const d = drawing.current;
    if (!d || d.fresh === 0) return;
    const chunk = d.buf;
    const s: Stroke = { userId: user.id, tool, color, size: width, points: chunk };
    strokes.current.push(s);
    socketRef.current?.emit("stroke:add", { roomId: room.id, stroke: { tool, color, size: width, points: chunk } });
    d.buf = [chunk[chunk.length - 1]];
    d.fresh = 0;
    d.last = performance.now();
  };

  const down = (e: RPointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = pos(e);
    drawing.current = { buf: [p], fresh: 1, last: performance.now() };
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
        <button className={tool === "pen" ? "on" : ""} onClick={() => setTool("pen")}>
          ✏️ Kalem
        </button>
        <button className={tool === "eraser" ? "on" : ""} onClick={() => setTool("eraser")}>
          🧽 Silgi
        </button>
        <span className="swatches">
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
          <input type="color" value={color} aria-label="Özel renk" onChange={(e) => { setColor(e.target.value); setTool("pen"); }} />
        </span>
        <label className="size">
          Kalınlık
          <input type="range" min={2} max={40} value={width} onChange={(e) => setWidth(Number(e.target.value))} />
        </label>
        {isOwner && <button onClick={clearBoard}>🗑️ Temizle</button>}
      </footer>
    </div>
  );
}
`,

  "src/styles.css": `:root {
  --bg: #0f172a; --panel: #1e293b; --line: #334155; --text: #e2e8f0; --muted: #94a3b8;
  --accent: #6366f1; --accent-2: #818cf8; --danger: #f87171;
  color-scheme: dark;
}
* { box-sizing: border-box; }
html, body, #root { height: 100%; margin: 0; }
body { background: var(--bg); color: var(--text); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
h1 { font-size: 1.25rem; margin: 0; } h2 { font-size: 1.05rem; margin: 0 0 .75rem; }
.muted { color: var(--muted); } .grow { flex: 1; min-width: 0; }
.center { min-height: 100%; display: grid; place-items: center; padding: 16px; }
.card { background: var(--panel); border: 1px solid var(--line); border-radius: 14px; padding: 18px; display: flex; flex-direction: column; gap: 10px; }
.auth { width: min(100%, 400px); } .auth h1 { font-size: 1.5rem; }
label { display: flex; flex-direction: column; gap: 4px; font-size: .9rem; }
input:not([type="color"]):not([type="range"]) { background: var(--bg); color: var(--text); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; font: inherit; min-width: 0; }
input:focus-visible, button:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 2px; }
button { background: var(--bg); color: var(--text); border: 1px solid var(--line); border-radius: 10px; padding: 9px 14px; font: inherit; cursor: pointer; }
button:hover { border-color: var(--accent-2); }
button:disabled { opacity: .6; cursor: wait; }
button.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
button.link { background: none; border: 0; color: var(--accent-2); padding: 4px; }
.errors { margin: 0; padding-left: 18px; color: var(--danger); font-size: .9rem; }
.notice { margin: 8px 16px 0; padding: 8px 12px; border-radius: 10px; background: #1e1b4b; border: 1px solid var(--accent); font-size: .9rem; }
.page { max-width: 960px; margin: 0 auto; padding: 0 16px 24px; }
.top { display: flex; align-items: center; gap: 12px; padding: 12px 16px; }
.page .top { padding-left: 0; padding-right: 0; } .page .top h1 { flex: 1; }
.grid { display: grid; grid-template-columns: 1.4fr 1fr; gap: 16px; align-items: start; }
.stack { display: flex; flex-direction: column; gap: 16px; }
.rooms { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.rooms li { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 8px 0; border-bottom: 1px solid var(--line); }
.board { height: 100%; display: flex; flex-direction: column; }
.board .top { border-bottom: 1px solid var(--line); padding: 8px 12px; }
.peers { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.chip { font-size: .8rem; padding: 2px 10px; border-radius: 999px; background: var(--panel); border: 1px solid var(--line); }
.chip.me { border-color: var(--accent-2); }
.stage { flex: 1; min-height: 0; display: grid; place-items: center; padding: 12px; }
.sheet { position: relative; background: #fff; border-radius: 10px; box-shadow: 0 8px 30px #0008; overflow: hidden; }
canvas { display: block; touch-action: none; cursor: crosshair; }
.cursor { position: absolute; transform: translate(6px, 6px); font-size: .75rem; padding: 1px 8px; border-radius: 999px; background: var(--accent); color: #fff; pointer-events: none; white-space: nowrap; }
.toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 10px 12px calc(10px + env(safe-area-inset-bottom)); border-top: 1px solid var(--line); background: var(--panel); }
.toolbar button.on { border-color: var(--accent-2); background: #312e81; }
.swatches { display: flex; align-items: center; gap: 6px; }
.swatch { width: 28px; height: 28px; border-radius: 50%; padding: 0; border: 2px solid var(--line); }
.swatch.on { border-color: #fff; }
.size { flex-direction: row; align-items: center; gap: 8px; }
input[type="color"] { width: 32px; height: 32px; padding: 0; border: 0; background: none; }
@media (max-width: 720px) { .grid { grid-template-columns: 1fr; } .peers { display: none; } }
`,
};

// --- Basit PNG üretici (uygulama simgesi): bağımlılık gerektirmez ---
function crc32(buf) {
  let crc = 0xffffffff;
  for (const byte of buf) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function makeIcon(N) {
  const raw = Buffer.alloc((N * 4 + 1) * N);
  const ax = 0.3 * N, ay = 0.7 * N, bx = 0.7 * N, by = 0.3 * N, R = 0.075 * N;
  for (let y = 0; y < N; y++) {
    raw[y * (N * 4 + 1)] = 0;
    for (let x = 0; x < N; x++) {
      const t = (x + y) / (2 * N);
      let r = 79 + (124 - 79) * t, g = 70 + (58 - 70) * t, b = 229 + (237 - 229) * t; // indigo -> mor
      // kalem çizgisi: iki nokta arası kalın beyaz çizgi
      const dx = bx - ax, dy = by - ay;
      const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
      const d = Math.hypot(x - (ax + u * dx), y - (ay + u * dy));
      const cov = Math.max(0, Math.min(1, R - d + 0.5));
      r += (255 - r) * cov; g += (255 - g) * cov; b += (255 - b) * cov;
      const i = y * (N * 4 + 1) + 1 + x * 4;
      raw[i] = r; raw[i + 1] = g; raw[i + 2] = b; raw[i + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

for (const [file, content] of Object.entries(files)) {
  const target = path.join(CLIENT, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, "utf8");
  console.log("oluşturuldu:", target);
}
fs.mkdirSync(path.join(CLIENT, "public"), { recursive: true });
fs.writeFileSync(path.join(CLIENT, "public", "icon-192.png"), makeIcon(192));
fs.writeFileSync(path.join(CLIENT, "public", "icon-512.png"), makeIcon(512));
console.log("oluşturuldu: ../client/public (uygulama simgeleri)");

const run = (cmd) => execSync(cmd, { cwd: CLIENT, stdio: "inherit" });
console.log("\nPaketler kuruluyor (1-2 dakika sürebilir)...\n");
run("npm install react react-dom socket.io-client");
run("npm install -D vite @vitejs/plugin-react typescript @types/react @types/react-dom @types/node vite-plugin-pwa");

console.log("\nBitti. Arayüzü başlatmak için: cd ../client  ve  npm run dev");