/**
 * True in `vite dev` and in the files build (`npm run build:files`): then the page has its files
 * mode and can list what the checker said. False in the public build, which holds neither: the
 * value is a literal there (vite.config.ts), so the code behind it is left out, and the build
 * fails if it is not (build/wayfinding-plugin.mjs, assertPublicBuild). Tests do not go through
 * vite.config.ts: they get true, and choose what a visitor sees with `development`.
 */
declare global {
  interface ImportMetaEnv {
    readonly WAYFINDING_DEVELOPER_TEXT?: boolean;
  }
}

export const DEVELOPER_TEXT: boolean = import.meta.env.WAYFINDING_DEVELOPER_TEXT ?? true;
