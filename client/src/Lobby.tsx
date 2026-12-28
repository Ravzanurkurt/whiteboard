import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { api, ApiError } from "./api";
import type { Room, User } from "./api";
import InstallButton from "./InstallButton";
import Logo from "./Logo";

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
        <Logo />
        <span className="grow" />
        <InstallButton />
        <span className="chip me">@{user.username}</span>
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
                <span className="avatar" aria-hidden>
                  {r.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="grow room-name">
                  {r.name} {r.hasPassword && <span title="Parolalı">🔒</span>}
                  <small className="muted">{r.ownerId === user.id ? "Sahibi sensin" : "Katıldığın oda"}</small>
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
