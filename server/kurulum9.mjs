// Adım 9: Yeni tasarım (ekran düzeni, araç çubuğu, renkler) + "Uygulamayı yükle" düğmesi
import fs from "node:fs";

if (!fs.existsSync("../client/src/Board.tsx") || !fs.existsSync("src/app.ts")) {
  console.error("HATA: Bu dosyayı `server` klasöründe çalıştır.");
  process.exit(1);
}

const C = "../client/src/";
const read = (f) => fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");

function patch(file, edits) {
  let s = read(file);
  for (const [from, to] of edits) {
    if (!s.includes(from)) {
      console.error("HATA: " + file + " beklenen biçimde değil. Bulunamayan kısım:\n  " + from.split("\n")[0].trim());
      process.exit(1);
    }
    s = s.replace(from, () => to);
  }
  return s;
}

const writes = {};

// ---- Board.tsx: araç çubuğunu gruplara ayır ----
let board = read(C + "Board.tsx");
if (!board.includes('className="group')) {
  const a = board.indexOf('<footer className="toolbar">');
  const b = board.indexOf("</footer>", a);
  if (a < 0 || b < 0) {
    console.error("HATA: Board.tsx içinde araç çubuğu bulunamadı.");
    process.exit(1);
  }
  const toolbar = `<footer className="toolbar">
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
      `;
  writes[C + "Board.tsx"] = board.slice(0, a) + toolbar + board.slice(b);
}

// ---- Lobby.tsx: marka başlığı, oda simgesi, yükle düğmesi ----
if (!read(C + "Lobby.tsx").includes("InstallButton")) {
  writes[C + "Lobby.tsx"] = patch(C + "Lobby.tsx", [
    ['import type { Room, User } from "./api";', 'import type { Room, User } from "./api";\nimport InstallButton from "./InstallButton";\nimport Logo from "./Logo";'],
    [
      `      <header className="top">
        <h1>Canlı Beyaz Tahta</h1>
        <span className="muted">@{user.username}</span>
        <button onClick={onLogout}>Çıkış</button>
      </header>`,
      `      <header className="top">
        <Logo />
        <span className="grow" />
        <InstallButton />
        <span className="chip me">@{user.username}</span>
        <button onClick={onLogout}>Çıkış</button>
      </header>`,
    ],
    [
      `                <span className="grow">
                  {r.name} {r.hasPassword && <span title="Parolalı">🔒</span>}
                </span>`,
      `                <span className="avatar" aria-hidden>
                  {r.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="grow room-name">
                  {r.name} {r.hasPassword && <span title="Parolalı">🔒</span>}
                  <small className="muted">{r.ownerId === user.id ? "Sahibi sensin" : "Katıldığın oda"}</small>
                </span>`,
    ],
  ]);
}

// ---- AuthForm.tsx: iki sütunlu karşılama ekranı ----
if (!read(C + "AuthForm.tsx").includes("InstallButton")) {
  writes[C + "AuthForm.tsx"] = patch(C + "AuthForm.tsx", [
    ['import type { User } from "./api";', 'import type { User } from "./api";\nimport InstallButton from "./InstallButton";\nimport Logo from "./Logo";'],
    [
      `      <form className="card auth" onSubmit={submit}>
        <h1>Canlı Beyaz Tahta</h1>`,
      `      <div className="auth-wrap">
      <section className="hero">
        <Logo />
        <h2>Fikirleri birlikte çiz.</h2>
        <p className="muted">Arkadaşlarınla veya ekibinle aynı tahtada, anlık olarak çalış.</p>
        <ul className="features">
          <li><span aria-hidden>⚡</span> Çizimler herkese anında yansır</li>
          <li><span aria-hidden>🔒</span> Hesaplı giriş, parolalı özel odalar</li>
          <li><span aria-hidden>📱</span> Telefon ve tablete uygulama gibi kurulur</li>
        </ul>
        <InstallButton />
      </section>
      <form className="card auth" onSubmit={submit}>
        <h1>{mode === "login" ? "Tekrar hoş geldin" : "Hesap oluştur"}</h1>`,
    ],
    ["      </form>\n    </main>", "      </form>\n      </div>\n    </main>"],
  ]);
}

const files = {
  [C + "Logo.tsx"]: `export default function Logo() {
  return (
    <span className="brand">
      <span className="logo" aria-hidden>
        <svg viewBox="0 0 24 24" width="18" height="18">
          <path d="M4 17c3-9 6-9 8-4s5 3 8-6" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <strong>Canlı Beyaz Tahta</strong>
    </span>
  );
}
`,

  [C + "InstallButton.tsx"]: `import { useEffect, useState } from "react";

type InstallEvent = Event & { prompt: () => Promise<void> };

function isInstalled() {
  const nav = navigator as Navigator & { standalone?: boolean };
  return matchMedia("(display-mode: standalone)").matches || nav.standalone === true;
}

export default function InstallButton() {
  const [ev, setEv] = useState<InstallEvent | null>(null);
  const [help, setHelp] = useState(false);
  const [installed, setInstalled] = useState(isInstalled);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault(); // tarayıcının kendi küçük penceresi yerine bizim düğmemiz çalışsın
      setEv(e as InstallEvent);
    };
    const onInstalled = () => setInstalled(true);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (installed) return null;

  async function click() {
    if (!ev) return setHelp((v) => !v);
    await ev.prompt();
    setEv(null);
  }

  return (
    <span className="install">
      <button onClick={click} aria-expanded={help}>
        <span aria-hidden>📲</span> Uygulamayı yükle
      </button>
      {help && (
        <div className="popover" role="dialog" aria-label="Kurulum yardımı">
          <strong>Telefona veya tablete kur</strong>
          <p>
            <b>Android (Chrome):</b> ⋮ menüsü → <i>Uygulamayı yükle</i>.
          </p>
          <p>
            <b>iPhone / iPad (Safari):</b> Paylaş düğmesi → <i>Ana Ekrana Ekle</i>.
          </p>
          <p className="muted">Kurulum için sitenin güvenli (https) bir adresten açılmış olması gerekir.</p>
          <button onClick={() => setHelp(false)}>Tamam</button>
        </div>
      )}
    </span>
  );
}
`,

  [C + "styles.css"]: `:root {
  --bg: #0b0d14; --panel: #141827; --panel-2: #1b2033; --line: #262d45; --text: #eef0f8; --muted: #8b93b0;
  --accent: #ff7a59; --accent-ink: #1a0e09; --accent-2: #ffb199; --teal: #2dd4bf; --danger: #ff8a8a;
  color-scheme: dark;
}
* { box-sizing: border-box; }
html, body, #root { height: 100%; margin: 0; }
body {
  color: var(--text); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  background:
    radial-gradient(900px 500px at 85% -10%, #ff7a5920, transparent),
    radial-gradient(800px 500px at -10% 110%, #2dd4bf16, transparent),
    var(--bg);
  background-attachment: fixed;
}
h1 { font-size: 1.25rem; margin: 0; letter-spacing: -.01em; } h2 { font-size: 1.05rem; margin: 0 0 .25rem; }
.muted { color: var(--muted); } .grow { flex: 1; min-width: 0; }
.center { min-height: 100%; display: grid; place-items: center; padding: 20px 16px; }

/* Kartlar, formlar, düğmeler */
.card { background: var(--panel); border: 1px solid var(--line); border-radius: 18px; padding: 20px; display: flex; flex-direction: column; gap: 12px; box-shadow: 0 10px 30px #0006; }
label { display: flex; flex-direction: column; gap: 6px; font-size: .9rem; color: var(--muted); }
input:not([type="color"]):not([type="range"]) { background: var(--bg); color: var(--text); border: 1px solid var(--line); border-radius: 12px; padding: 11px 13px; font: inherit; min-width: 0; transition: border-color .15s; }
input:not([type="color"]):not([type="range"]):hover { border-color: #3a4366; }
input:focus-visible, button:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 2px; }
button { background: var(--panel-2); color: var(--text); border: 1px solid var(--line); border-radius: 12px; padding: 9px 14px; font: inherit; cursor: pointer; transition: border-color .15s, background .15s, transform .05s; }
button:hover { border-color: var(--accent-2); } button:active { transform: translateY(1px); }
button:disabled { opacity: .6; cursor: wait; }
button.primary { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); font-weight: 650; }
button.primary:hover { background: #ff8c6f; }
button.link { background: none; border: 0; color: var(--accent-2); padding: 4px; }
.errors { margin: 0; padding-left: 18px; color: var(--danger); font-size: .9rem; }
.notice { margin: 8px 16px 0; padding: 9px 14px; border-radius: 12px; background: var(--panel); border: 1px solid var(--line); border-left: 3px solid var(--accent); font-size: .9rem; }
.chip { font-size: .8rem; padding: 3px 11px; border-radius: 999px; background: var(--panel-2); border: 1px solid var(--line); white-space: nowrap; }
.chip.me { border-color: var(--accent-2); }

/* Marka */
.brand { display: inline-flex; align-items: center; gap: 10px; font-size: 1.05rem; }
.logo { width: 32px; height: 32px; border-radius: 10px; display: grid; place-items: center; color: var(--accent-ink); background: linear-gradient(135deg, var(--accent), #ffb347); }

/* Giriş ekranı */
.auth-wrap { width: min(100%, 920px); display: grid; grid-template-columns: 1.1fr 1fr; gap: 40px; align-items: center; }
.hero { display: flex; flex-direction: column; gap: 14px; }
.hero h2 { font-size: clamp(1.9rem, 4vw, 2.7rem); line-height: 1.1; letter-spacing: -.03em; margin-top: 18px; }
.hero p { margin: 0; max-width: 34ch; }
.features { list-style: none; margin: 6px 0 4px; padding: 0; display: flex; flex-direction: column; gap: 8px; color: #c9cee3; }
.features li { display: flex; gap: 10px; align-items: center; }
.auth h1 { font-size: 1.5rem; } .auth p { margin: -6px 0 4px; }

/* Lobi */
.page { max-width: 980px; margin: 0 auto; padding: 0 16px 32px; }
.top { display: flex; align-items: center; gap: 10px; padding: 14px 16px; }
.page .top { padding-left: 0; padding-right: 0; padding-top: 20px; padding-bottom: 20px; }
.grid { display: grid; grid-template-columns: 1.4fr 1fr; gap: 16px; align-items: start; }
.stack { display: flex; flex-direction: column; gap: 16px; }
.rooms { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.rooms li { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 10px; border: 1px solid var(--line); border-radius: 14px; background: var(--panel-2); }
.avatar { width: 38px; height: 38px; border-radius: 11px; display: grid; place-items: center; font-weight: 700; color: var(--accent-ink); background: linear-gradient(135deg, var(--teal), #7dd3fc); }
.room-name { display: flex; flex-direction: column; line-height: 1.25; overflow: hidden; text-overflow: ellipsis; }
.room-name small { font-size: .78rem; }
.rooms li button { padding: 7px 12px; }

/* Uygulamayı yükle */
.install { position: relative; display: inline-block; }
.popover { position: absolute; right: 0; top: calc(100% + 8px); z-index: 10; width: min(320px, 86vw); background: var(--panel); border: 1px solid var(--line); border-radius: 14px; padding: 14px; box-shadow: 0 16px 40px #000a; display: flex; flex-direction: column; gap: 6px; font-size: .9rem; }
.popover p { margin: 0; } .hero .popover { left: 0; right: auto; }

/* Tahta */
.board { height: 100%; display: flex; flex-direction: column; }
.board .top { border-bottom: 1px solid var(--line); padding: 10px 14px; background: #0b0d14cc; backdrop-filter: blur(8px); }
.peers { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.stage { flex: 1; min-height: 0; display: grid; place-items: center; padding: 14px; background-image: radial-gradient(#ffffff14 1px, transparent 1px); background-size: 22px 22px; }
.sheet { position: relative; background: #fff; border-radius: 12px; box-shadow: 0 0 0 1px #fff2, 0 20px 50px #000a; overflow: hidden; }
canvas { display: block; touch-action: none; cursor: crosshair; }
.cursor { position: absolute; transform: translate(6px, 6px); font-size: .75rem; padding: 1px 8px; border-radius: 999px; background: var(--accent); color: var(--accent-ink); font-weight: 600; pointer-events: none; white-space: nowrap; }

/* Araç çubuğu */
.toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 8px 14px; margin: 0 12px calc(12px + env(safe-area-inset-bottom)); padding: 10px 14px; border: 1px solid var(--line); border-radius: 20px; background: #141827ee; backdrop-filter: blur(10px); box-shadow: 0 10px 30px #0008; }
.group { display: flex; align-items: center; gap: 6px; }
.group + .group { padding-left: 14px; border-left: 1px solid var(--line); }
.tool { display: inline-flex; align-items: center; gap: 6px; padding: 8px 12px; }
.tool.on { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); font-weight: 650; }
.tool.danger:hover { border-color: var(--danger); }
.colors { flex-wrap: wrap; max-width: 560px; }
.swatch { width: 26px; height: 26px; border-radius: 50%; padding: 0; border: 2px solid #ffffff26; flex: none; }
.swatch:hover { transform: scale(1.12); }
.swatch.on { border-color: #fff; box-shadow: 0 0 0 2px var(--accent); }
input[type="color"] { -webkit-appearance: none; appearance: none; width: 26px; height: 26px; padding: 0; border: 2px dashed #ffffff55; border-radius: 50%; background: none; cursor: pointer; flex: none; }
input[type="color"]::-webkit-color-swatch-wrapper { padding: 0; } input[type="color"]::-webkit-color-swatch { border: 0; border-radius: 50%; }
.size { flex-direction: row; align-items: center; gap: 10px; }
.brush { width: 42px; height: 42px; display: grid; place-items: center; border-radius: 12px; background: #fff1; }
.brush i { display: block; border-radius: 50%; max-width: 38px; max-height: 38px; }
input[type="range"] { width: 110px; accent-color: var(--accent); }

@media (max-width: 760px) {
  .auth-wrap { grid-template-columns: 1fr; gap: 22px; } .features { display: none; } .hero h2 { margin-top: 8px; font-size: 1.7rem; }
  .grid { grid-template-columns: 1fr; } .peers { display: none; }
  .lbl { display: none; } .tool { padding: 9px 12px; }
  .toolbar { gap: 8px; padding: 9px 10px; justify-content: space-between; }
  .group + .group { padding-left: 0; border-left: 0; }
  .colors { order: 3; width: 100%; max-width: none; flex-wrap: nowrap; overflow-x: auto; padding: 2px 0 4px; }
  input[type="range"] { width: 90px; }
}
`,
};

for (const [file, content] of Object.entries(files)) {
  fs.writeFileSync(file, content, "utf8");
  console.log("oluşturuldu:", file);
}
for (const [file, content] of Object.entries(writes)) {
  fs.writeFileSync(file, content, "utf8");
  console.log("güncellendi:", file);
}
console.log("\nBitti. Tarayıcıda sayfayı yenile (F5).");