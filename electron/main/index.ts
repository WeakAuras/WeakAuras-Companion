import path, { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  protocol,
  shell,
  Tray,
} from "electron";
import type { OpenDialogOptions } from "electron";

import log from "electron-log/main";
import Store from "electron-store";
import type { UpdateCheckResult } from "electron-updater";
import { autoUpdater } from "electron-updater";

import {
  createDeepLinkQueue,
  rendererReadyChannel,
} from "../../src/libs/deep-link-queue";
import {
  toUpdaterReleaseInfo,
  updaterEventChannel,
} from "../../src/libs/updater-event";
import type { UpdaterEvent } from "../../src/libs/updater-event";
import type { WagoRequest } from "../../src/libs/wago-request";

import {
  buildUpdateAvailableNotificationOptions,
  buildUpdateDownloadUrl,
  downloadNowNotificationActionIndex,
} from "./update-available-notification";
import { sendWagoRequest } from "./wago-request";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

process.env.DIST_ELECTRON = join(__dirname, "..");
process.env.DIST = join(process.env.DIST_ELECTRON, "../dist");

process.env.PUBLIC = process.env.VITE_DEV_SERVER_URL
  ? join(process.env.DIST_ELECTRON, "../public")
  : process.env.DIST;

const isDevelopment = process.env.NODE_ENV !== "production";
const preload = join(__dirname, "../preload/index.mjs");
const url = process.env.VITE_DEV_SERVER_URL;
const indexHtml = join(process.env.DIST, "index.html");

process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = "true";

// Scheme must be registered before the app is ready
protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { secure: true, standard: true } },
]);

const store = new Store();
Store.initRenderer();
const configStoreSerialized = store.get("configStore");
let config: { beta: boolean; startminimize?: boolean; minimized?: boolean };

if (typeof configStoreSerialized === "string") {
  config = JSON.parse(configStoreSerialized);
} else {
  config = {
    beta: false,
    minimized: false,
  };
}

let cancellationToken: { cancel: () => void };

autoUpdater.autoDownload = false;
autoUpdater.allowDowngrade = true;
autoUpdater.allowPrerelease = autoUpdater.allowPrerelease || config.beta;
log.transports.file.level = "info";
autoUpdater.logger = log;

log.initialize({ preload: true });
log.info("App starting...");

let tray: Tray | null = null;
let contextMenu: Menu | null = null;
let mainWindow: BrowserWindow | null = null;
const winURL = null;
let updateAvailableNotificationShown = false;

function sendUpdaterEvent(event: UpdaterEvent) {
  if (!mainWindow?.webContents) return;
  mainWindow.webContents.send(updaterEventChannel, event);
}

const trayIconPath = join(
  process.env.PUBLIC,
  process.platform === "darwin" ? "icon-light.png" : "bigicon.png",
);
const notificationIconPath = join(
  process.env.PUBLIC,
  process.platform === "darwin" ? "icon.png" : "bigicon.png",
);

const trayIcon = nativeImage.createFromPath(trayIconPath);
const notificationIcon = nativeImage.createFromPath(notificationIconPath);

const deepLinkQueue = createDeepLinkQueue((link) => {
  mainWindow?.webContents.send("linkHandler", link);
});

function handleLinks(link: string) {
  deepLinkQueue.enqueue(link);
}

app.on("open-url", (event, url) => {
  event.preventDefault();
  handleLinks(url);
});

async function createWindow() {
  deepLinkQueue.markNotReady();

  const isMac = process.platform === "darwin";

  mainWindow = new BrowserWindow({
    height: 720,
    width: 940,
    minHeight: 720,
    minWidth: 940,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    titleBarStyle: isMac ? "hidden" : undefined,
    ...(isMac
      ? {
          trafficLightPosition: { x: -100, y: -100 },
        }
      : {}),
    icon: notificationIcon,
    resizable: true,
    webPreferences: {
      preload,
      disableBlinkFeatures: "Auxclick",
      webSecurity: process.env.NODE_ENV !== "development",
      allowRunningInsecureContent: false,
      nodeIntegration: true,
      nodeIntegrationInWorker: true,
      contextIsolation: false,
    },
    show: !config.startminimize,
  });

  mainWindow.webContents.on("did-start-loading", () => {
    deepLinkQueue.markNotReady();
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    // electron-vite-vue#298
    mainWindow.loadURL(url);
    // Open devTools if the app is not packaged
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    mainWindow.loadFile(indexHtml);
  }

  // Make all links open with the browser, not with the application
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https:")) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  mainWindow?.on("closed", () => {
    deepLinkQueue.markNotReady();
    mainWindow = null;
  });

  mainWindow?.setMenu(null);

  mainWindow?.on("minimize", () => {
    if (mainWindow?.isMinimized()) {
      mainWindow?.minimize();

      if (process.platform === "darwin") {
        app.dock.hide();
      }
    }
  });

  // Protocol handler for Windows
  if (process.platform === "win32" || process.platform === "linux") {
    handleLinks(process.argv.pop());
  }

  mainWindow?.on("closed", () => {
    mainWindow = null;
  });

  mainWindow?.webContents.once("dom-ready", () => {
    mainWindow?.webContents.send(
      "setAllowPrerelease",
      autoUpdater.allowPrerelease,
    );
  });

  tray = new Tray(trayIcon);

  contextMenu = Menu.buildFromTemplate([
    {
      label: "Open WeakAuras Companion",
      click: () => {
        mainWindow?.show();

        if (process.platform === "darwin") {
          void app.dock.show();
        }
      },
    },
    {
      label: "Check for Companion Updates",
      click: () => {
        if (cancellationToken) {
          cancellationToken.cancel();
        }

        autoUpdater
          .checkForUpdates()
          .then((UpdateCheckResult: UpdateCheckResult) => {
            ({ cancellationToken } = UpdateCheckResult);
          });
      },
    },
    {
      label: "Open Developer Tools",
      click: () => {
        mainWindow?.webContents.openDevTools({ mode: "detach" });
      },
    },
    { type: "separator" },
    {
      label: "Check for Aura Updates",
      click: () => {
        mainWindow?.webContents.send("refreshWago");
      },
    },
    { type: "separator" },
    {
      label: "Quit",
      click: () => {
        app.quit();
      },
    },
  ]);

  tray?.on("right-click", () => tray?.popUpContextMenu(contextMenu));

  // Ignore double click events for the tray icon
  tray?.setIgnoreDoubleClickEvents(true);

  tray?.on("click", () => {
    if (mainWindow?.isVisible()) {
      mainWindow?.hide();

      if (process.platform === "darwin") {
        app.dock.hide();
      }
    } else {
      mainWindow?.show();

      if (process.platform === "darwin") {
        void app.dock.show();
      }
    }
  });

  mainWindow?.webContents.on("will-navigate", (event) => {
    if (mainWindow?.webContents.getURL() !== winURL) {
      event.preventDefault();
    }
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (event, argv) => {
    // Protocol handler for Windows
    if (process.platform === "win32" || process.platform === "linux") {
      handleLinks(argv.pop());
    }

    // Someone tried to run a second instance, focus our window instead
    if (mainWindow) {
      if (!mainWindow?.isVisible()) {
        mainWindow?.show();
      }
      mainWindow?.focus();
    }
  });

  app.whenReady().then(() => {
    createWindow();

    if (process.platform === "darwin") {
      app.dock.show();
    }

    if (process.env.NODE_ENV === "production") {
      autoUpdater
        .checkForUpdates()
        .then((UpdateCheckResult: UpdateCheckResult) => {
          ({ cancellationToken } = UpdateCheckResult);
        });
    }
  });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("activate", () => {
  if (mainWindow === null) {
    createWindow();

    if (process.platform === "darwin") {
      void app.dock.show();
    }
  }
});

// important for notifications on Windows
app.setAppUserModelId("wtf.weakauras.companion");
app.setAsDefaultProtocolClient("weakauras-companion");

app.on("web-contents-created", (webContentsCreatedEvent, webContents) => {
  webContents.on("before-input-event", (beforeInputEvent, input) => {
    const { code, alt, control, shift, meta } = input;

    // Shortcut: toggle devTools
    if (shift && control && !alt && !meta && code === "KeyI") {
      mainWindow.webContents.openDevTools({ mode: "detach" });
    }

    // Shortcut: window reload
    if (shift && control && !alt && !meta && code === "KeyR") {
      mainWindow.reload();
    }
  });
});

ipcMain.on("get-user-data-path", (event) => {
  event.returnValue = app.getPath("userData");
});

ipcMain.on(rendererReadyChannel, (event) => {
  if (event.sender !== mainWindow?.webContents) return;
  deepLinkQueue.markReady();
});

ipcMain.handle("openDialog", (event, args: OpenDialogOptions) => {
  return dialog.showOpenDialog(
    BrowserWindow.fromWebContents(event.sender),
    args,
  );
});

// event used when clicking on notifications
ipcMain.handle("open", () => {
  mainWindow?.show();
  mainWindow?.focus();

  if (process.platform === "darwin") {
    void app.dock.show();
  }
});

ipcMain.handle("minimize", () => {
  mainWindow?.hide();

  if (process.platform === "darwin") {
    app.dock.hide();
  }
});

ipcMain.handle("close", () => {
  app.quit();
});

ipcMain.handle("installUpdates", () => {
  autoUpdater.quitAndInstall();
});

ipcMain.handle("autoStart", (_event, enable: boolean) => {
  app.setLoginItemSettings({
    openAtLogin: enable,
  });
});

let lastNotificationBody = "";

ipcMain.handle(
  "postFetchingNewUpdateNotification",
  (_event, news: string[]) => {
    const text: string = news.join("\n");

    if (text === "" || text === lastNotificationBody) {
      return;
    } // prevent notification spam

    const notification = new Notification({
      title: "New update ready to install",
      body: text,
      icon: notificationIcon,
    });

    notification.on("click", () => {
      mainWindow?.show();
      mainWindow?.focus();
    });

    notification.show();
    lastNotificationBody = text;
  },
);

ipcMain.handle("checkUpdates", (_event, isBeta) => {
  if (cancellationToken) {
    cancellationToken.cancel();
  }
  autoUpdater.allowPrerelease = isBeta === true;

  autoUpdater.checkForUpdates().then((UpdateCheckResult: UpdateCheckResult) => {
    ({ cancellationToken } = UpdateCheckResult);
  });
});

ipcMain.handle("refreshWago", () => {
  mainWindow?.webContents.send("refreshWago");
});

// The channel name is wagoRequestChannel in src/libs/wago-request.ts
ipcMain.handle("wagoRequest", (_event, request: WagoRequest) => {
  return sendWagoRequest(request);
});

ipcMain.handle("getStore", (event, key) => {
  return store.get(key);
});

ipcMain.handle("setStore", (event, key, value) => {
  return store.set(key, value);
});

ipcMain.handle("deleteStore", (event, key) => {
  return store.delete(key);
});

ipcMain.handle("getLang", () => {
  if (typeof configStoreSerialized === "string") {
    return JSON.parse(configStoreSerialized).lang;
  }
});

// updater functions
autoUpdater.on("checking-for-update", () => {
  sendUpdaterEvent({ type: "checking-for-update" });
});

autoUpdater.on("update-available", (info) => {
  sendUpdaterEvent({
    type: "update-available",
    updateInfo: toUpdaterReleaseInfo(info),
  });

  if (!updateAvailableNotificationShown) {
    const notification = new Notification(
      buildUpdateAvailableNotificationOptions(info, notificationIcon),
    );

    notification.on("action", (_event, actionIndex) => {
      if (actionIndex === downloadNowNotificationActionIndex) {
        void shell.openExternal(buildUpdateDownloadUrl(info));
      }
    });

    notification.show();

    // show update-available notification only once
    updateAvailableNotificationShown = true;
  }
});

autoUpdater.on("update-not-available", (info) => {
  sendUpdaterEvent({
    type: "update-not-available",
    updateInfo: toUpdaterReleaseInfo(info),
  });
});

autoUpdater.on("error", (err: Error, message?: string) => {
  sendUpdaterEvent({
    type: "error",
    error: err.message,
    ...(message === undefined ? {} : { message }),
  });
  if (mainWindow?.webContents) mainWindow.setProgressBar(-1);
});

autoUpdater.on("download-progress", (info) => {
  sendUpdaterEvent({ type: "download-progress", percent: info.percent });
  if (mainWindow?.webContents) mainWindow.setProgressBar(info.percent / 100);
});

autoUpdater.on("update-downloaded", (event) => {
  sendUpdaterEvent({
    type: "update-downloaded",
    updateInfo: toUpdaterReleaseInfo(event),
  });
  if (mainWindow?.webContents) mainWindow.setProgressBar(-1);
});

// Exit cleanly on request from parent process in development mode.
if (isDevelopment) {
  if (process.platform === "win32") {
    process.on("message", (data) => {
      if (data === "graceful-exit") {
        app.quit();
      }
    });
  } else {
    process.on("SIGTERM", () => {
      app.quit();
    });
  }
}
