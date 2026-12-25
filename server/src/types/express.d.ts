export {};

declare global {
  namespace Express {
    interface Request {
      auth?: {
        user: { id: string; username: string; email: string };
        tokenHash: string;
        csrfToken: string;
      };
    }
  }
}
