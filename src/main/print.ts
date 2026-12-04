import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BrowserWindow, session } from 'electron';
import { FIT_SCRIPT, type Freezer } from './forensics/freeze';
import { escapeHtml } from './util';

/**
 * Prints a page to PDF with the print engine that ships inside the app, in a hidden window with no
 * scripts and no network. The text stays real text in the PDF, so it can be selected and searched.
 */
export const printToPdf: Freezer = async (html, footer) => {
  // Loaded from a private file, not a data: address, because documents can be large.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'citeseal-freeze-'));
  const file = path.join(dir, 'page.html');
  fs.writeFileSync(file, html, { mode: 0o600 });
  // Its own session, so shutting off the network here cannot touch the app's own window.
  const ses = session.fromPartition('freeze');
  ses.webRequest.onBeforeRequest((details, done) => done({ cancel: !/^(file|data|devtools):/.test(details.url) }));
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  try {
    await win.loadFile(file);
    // A transcript says which of its sections are pages to fit. The window runs no scripts of its own (and a model's
    // words cannot start one), so the fitting is run from here, through the debugger, which is ours.
    if (html.includes('data-fit')) {
      win.webContents.debugger.attach('1.3');
      try {
        await win.webContents.debugger.sendCommand('Runtime.evaluate', { expression: FIT_SCRIPT, returnByValue: true });
      } finally {
        win.webContents.debugger.detach();
      }
    }
    const safe = escapeHtml(footer);
    return await win.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      displayHeaderFooter: true,
      preferCSSPageSize: true,
      headerTemplate: '<span></span>',
      footerTemplate: `<div style="width:100%;padding:0 18mm;font:7pt Helvetica,Arial,sans-serif;color:#666;display:flex;justify-content:space-between"><span>${safe}</span><span>page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
    });
  } finally {
    if (!win.isDestroyed()) win.destroy();
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
