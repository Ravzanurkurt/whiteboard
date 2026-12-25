import { defineConfig, loadEnv } from "vite";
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
            '<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="' + csp + '" />'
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
