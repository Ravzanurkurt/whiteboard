# Güvenlik Politikası

## Açık bildirimi
Bir güvenlik açığı bulduysan lütfen herkese açık bir issue açma. Bunun yerine bu deponun **Security** sekmesinden
"Report a vulnerability" ile özel olarak bildir. Mümkün olduğunca hızlı yanıt vermeye çalışırım.

## Alınan önlemler (OWASP Top 10)
- **Erişim kontrolü:** Her oda isteğinde üyelik sunucuda doğrulanır. Üye olmayan kişi için oda "yok" gibi görünür (IDOR koruması). Oda silme ve tahta temizleme sadece sahibine açıktır.
- **Kriptografi:** Parolalar Argon2id ile saklanır. Oturum anahtarı rastgele üretilir ve veritabanında sadece özeti tutulur.
- **Enjeksiyon:** Prisma parametreli sorgular, Zod ile her girdi için sıkı şema doğrulaması.
- **Kimlik doğrulama:** Hesap kilitleme (5 yanlış deneme), hız sınırı, kullanıcı varlığını sızdırmayan hata mesajları.
- **Oturum ve CSRF:** HttpOnly, SameSite=Strict, Secure çerez. Origin kontrolü ve CSRF jetonu.
- **Gerçek zamanlı kanal:** WebSocket bağlantısında Origin ve oturum kontrolü, olay başına şema doğrulama, hız sınırı, mesaj boyutu sınırı.
- **Güvenli yapılandırma:** Helmet, katı CSP, HSTS (üretimde), gizli bilgiler sadece ortam değişkenlerinde.
- **Zafiyetli bileşenler:** Dependabot, CodeQL ve `npm audit` ile sürekli takip.
- **Günlükleme:** Hassas alanlar (çerez, parola) günlüklerden gizlenir.

Hiçbir yazılımın %100 güvenli olduğu iddia edilemez. Bu liste katmanlı savunma yaklaşımını gösterir.
