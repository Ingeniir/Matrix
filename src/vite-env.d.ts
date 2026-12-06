/// <reference types="vite/client" />

// Icônes hugeicons citées dans src, extraites au build (vite.config.ts).
declare module 'virtual:hugeicons' {
  export const icons: import('@iconify/react').IconifyJSON;
}
