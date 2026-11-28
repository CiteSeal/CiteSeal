// Types for electron-vite's `?asset` imports, which give the path of a file bundled with the main process.
/// <reference types="electron-vite/node" />

// Set when the app is built, never at run time. See "App registrations built into a release" in README.md.
interface ImportMetaEnv {
  readonly MAIN_VITE_DROPBOX_CLIENT_ID?: string;
  readonly MAIN_VITE_ONEDRIVE_CLIENT_ID?: string;
  readonly MAIN_VITE_BOX_SIGNIN_URL?: string;
}
