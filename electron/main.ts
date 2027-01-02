import { app, BrowserWindow } from 'electron';
import path from 'node:path';
import { DatabaseManager } from './db/database';
import { registerIpcHandlers } from './ipc/registerHandlers';
import { DesktopLicensingManager } from './licensing/licensingManager';

let mainWindow: BrowserWindow | null = null;
let dbManager: DatabaseManager | null = null;
let licensingManager: DesktopLicensingManager | null = null;

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1024,
    minHeight: 680,
    title: 'VyaparFlow — Billing & Accounting',
    backgroundColor: '#f4f6f9',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  // Block unexpected navigation and external window creation from the renderer
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const allowedDev = process.env.VITE_DEV_SERVER_URL;
    const isAllowedDev = Boolean(allowedDev && targetUrl.startsWith(allowedDev));
    const isLocalDist = targetUrl.startsWith('file://');
    if (!isAllowedDev && !isLocalDist) {
      event.preventDefault();
    }
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  const userDataDir = app.getPath('userData');
  dbManager = await DatabaseManager.create(userDataDir);
  licensingManager = new DesktopLicensingManager(userDataDir, {
    appVersion: app.getVersion(),
  });
  registerIpcHandlers(dbManager, licensingManager);
  void licensingManager.initialize();
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  dbManager?.close();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
