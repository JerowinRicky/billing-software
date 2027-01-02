"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
const node_path_1 = __importDefault(require("node:path"));
const database_1 = require("./db/database");
const registerHandlers_1 = require("./ipc/registerHandlers");
const licensingManager_1 = require("./licensing/licensingManager");
let mainWindow = null;
let dbManager = null;
let licensingManager = null;
function createMainWindow() {
    mainWindow = new electron_1.BrowserWindow({
        width: 1280,
        height: 820,
        minWidth: 1024,
        minHeight: 680,
        title: 'VyaparFlow — Billing & Accounting',
        backgroundColor: '#f4f6f9',
        webPreferences: {
            preload: node_path_1.default.join(__dirname, 'preload.js'),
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
    }
    else {
        void mainWindow.loadFile(node_path_1.default.join(__dirname, '..', '..', 'dist', 'index.html'));
    }
    mainWindow.on('closed', () => {
        mainWindow = null;
    });
}
electron_1.app.whenReady().then(async () => {
    const userDataDir = electron_1.app.getPath('userData');
    dbManager = await database_1.DatabaseManager.create(userDataDir);
    licensingManager = new licensingManager_1.DesktopLicensingManager(userDataDir, {
        appVersion: electron_1.app.getVersion(),
    });
    (0, registerHandlers_1.registerIpcHandlers)(dbManager, licensingManager);
    void licensingManager.initialize();
    createMainWindow();
    electron_1.app.on('activate', () => {
        if (electron_1.BrowserWindow.getAllWindows().length === 0) {
            createMainWindow();
        }
    });
});
electron_1.app.on('window-all-closed', () => {
    dbManager?.close();
    if (process.platform !== 'darwin') {
        electron_1.app.quit();
    }
});
