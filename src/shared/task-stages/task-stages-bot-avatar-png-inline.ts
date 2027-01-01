// Borca bot avatars (task-stages-bot-avatar-images.ts): a Vite `?inline` PNG import is a
// data:image/png;base64 string. vite/client types it for the renderer; this ambient declaration
// covers the main (node) program too. A script file, not a .d.ts: src/**/*.d.ts is gitignored.
declare module '*.png?inline' {
  const dataUri: string
  export default dataUri
}
