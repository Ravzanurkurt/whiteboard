import { useEffect, useState } from "react";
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
