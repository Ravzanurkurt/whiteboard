import { useEffect, useState } from "react";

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
