import { app, Menu, nativeImage, Tray } from 'electron';
import fs from 'node:fs';
import trayIco from '../../build/tray/tray.ico?asset';
import trayTemplate from '../../build/tray/trayTemplate.png?asset';
import trayTemplate2x from '../../build/tray/trayTemplate@2x.png?asset';

/**
 * The app's icon in the macOS menu bar and the Windows notification area. Closing the window only hides it:
 * the app, and any review the assistant is answering, keeps running until it is quit from here.
 */
export function createTray(opts: { open(): void; quit(): void; running(): number }): { refresh(): void } {
  let icon: Electron.NativeImage;
  if (process.platform === 'darwin') {
    // A template image: black and transparent, tinted by the system for light and dark menu bars.
    icon = nativeImage.createEmpty();
    icon.addRepresentation({ scaleFactor: 1, buffer: fs.readFileSync(trayTemplate) });
    icon.addRepresentation({ scaleFactor: 2, buffer: fs.readFileSync(trayTemplate2x) });
    icon.setTemplateImage(true);
  } else {
    icon = nativeImage.createFromPath(trayIco);
  }
  const tray = new Tray(icon);
  tray.setToolTip('CiteSeal');
  // Windows opens the app on a click; on macOS a click shows the menu, as menu bar items do.
  if (process.platform !== 'darwin') tray.on('click', () => opts.open());

  const refresh = () => {
    const n = opts.running();
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open CiteSeal', click: () => opts.open() },
        {
          label: n === 0 ? 'No sessions running' : n === 1 ? '1 session running' : `${n} sessions running`,
          enabled: false,
        },
        { type: 'separator' },
        { label: 'Quit CiteSeal', click: () => opts.quit() },
      ]),
    );
    tray.setToolTip(n === 0 ? 'CiteSeal' : `CiteSeal: ${n === 1 ? '1 session' : `${n} sessions`} running`);
  };
  refresh();
  app.on('will-quit', () => tray.destroy());
  return { refresh };
}
