import { useState } from "react";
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
