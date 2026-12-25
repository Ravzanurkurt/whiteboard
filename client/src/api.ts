export const API_URL: string = import.meta.env.VITE_API_URL || "http://localhost:4000";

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
