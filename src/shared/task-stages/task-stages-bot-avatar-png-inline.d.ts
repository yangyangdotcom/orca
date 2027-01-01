// Borca bot avatars (task-stages-bot-avatar-images.ts): a Vite `?inline` PNG import is a
// data:image/png;base64 string. A .d.ts with no import/export stays an ambient declaration even
// under moduleDetection "force" (CLI / bot-evals projects); vite/client covers the renderer.
declare module '*.png?inline' {
  const src: string
  export default src
}
