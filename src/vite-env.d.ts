/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Adressen till backend på Railway, t.ex. https://ai-world-production.up.railway.app (sätts i Vercel). */
  readonly VITE_API_URL?: string;
}
