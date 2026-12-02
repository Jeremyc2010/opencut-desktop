const { app, BrowserWindow, Menu, shell, dialog } = require("electron");
const { spawn } = require("node:child_process");
const http = require("node:http");
const path = require("node:path");
const fs = require("node:fs");
const { readDesktopEnv } = require("./env.cjs");

// Shared with scripts/package.cjs so build-time and runtime values cannot drift.
const desktopEnv = readDesktopEnv();

// Fixed origin: IndexedDB/OPFS storage is keyed by origin, so the port must
// never change or saved projects would appear to vanish.
const HOST = "127.0.0.1";
const PORT = Number(
  process.env.OPENCUT_PORT || desktopEnv.OPENCUT_PORT || 47821,
);
const ORIGIN = `http://${HOST}:${PORT}`;

// Packaged builds ship the server as an extra resource; `electron .` in
// development uses the staged ./server directory next to this file.
const SERVER_DIR = app.isPackaged
  ? path.join(process.resourcesPath, "server", "apps", "web")
  : path.join(__dirname, "server", "apps", "web");
const SERVER_ENTRY = path.join(SERVER_DIR, "server.js");

const SMOKE_TEST = process.argv.includes("--smoke-test");
const SMOKE_LOG =
  process.env.OPENCUT_SMOKE_LOG ||
  path.join(app.getPath("temp"), "opencut-desktop-smoke.log");

const START_PAGE = "/projects";
const LOAD_ATTEMPTS = 3;

const SPLASH_HTML = `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html>
<html><head><meta charset="utf-8"><title>OpenCut</title>
<style>
  html,body{height:100%;margin:0;background:#0a0a0a;color:#f5f5f5;
    font-family:system-ui,-apple-system,"Segoe UI",sans-serif;
    display:flex;align-items:center;justify-content:center;-webkit-user-select:none}
  .wrap{display:flex;flex-direction:column;align-items:center;gap:18px}
  .name{font-size:28px;font-weight:600;letter-spacing:-.02em}
  .msg{font-size:13px;color:#8b8b8b}
  .dot{width:26px;height:26px;border-radius:50%;border:2px solid #2a2a2a;
    border-top-color:#f5f5f5;animation:spin .8s linear infinite}
  @keyframes spin{to{transform:rotate(360deg)}}
</style></head>
<body><div class="wrap"><div class="dot"></div><div class="name">OpenCut</div>
<div class="msg">Starting the editor…</div></div></body></html>`)}`;

let serverChild = null;
let ownsServer = false;
let mainWindow = null;
let quitting = false;
let serverLog = "";
let loadFailures = 0;

function appendLog(chunk) {
  serverLog = (serverLog + chunk.toString()).slice(-8000);
}

function requestStatus(urlPath, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const req = http.get(
      { host: HOST, port: PORT, path: urlPath, timeout: timeoutMs },
      (res) => {
        res.resume();
        resolve(res.statusCode || 0);
      },
    );
    req.on("error", () => resolve(0));
    req.on("timeout", () => {
      req.destroy();
      resolve(0);
    });
  });
}

// Only our own build answers /api/health with 200. Any other status means
// something else owns the port, and reusing it would show foreign content.
function serverHealth() {
  return requestStatus("/api/health");
}

async function waitForServer({ timeoutMs }) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (serverChild && serverChild.exitCode !== null) return false;
    if ((await serverHealth()) === 200) return true;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

function serverEnv() {
  const env = {
    ...process.env,
    ...desktopEnv,
    ELECTRON_RUN_AS_NODE: "1",
    NODE_ENV: "production",
    PORT: String(PORT),
    HOSTNAME: HOST,
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_SITE_URL: ORIGIN,
  };

  delete env.OPENCUT_PORT;

  // Packaged Electron rejects most NODE_OPTIONS; never leak it into the child.
  delete env.NODE_OPTIONS;

  return env;
}

function startServer() {
  serverChild = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: SERVER_DIR,
    env: serverEnv(),
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  ownsServer = true;
  serverChild.stdout.on("data", appendLog);
  serverChild.stderr.on("data", appendLog);

  serverChild.on("exit", (code) => {
    serverChild = null;
    if (quitting || SMOKE_TEST) return;

    dialog.showErrorBox(
      "OpenCut stopped unexpectedly",
      `The local editor service exited with code ${code}.\n\n${serverLog.slice(-1500)}`,
    );
    app.quit();
  });
}

function stopServer() {
  if (!serverChild || !ownsServer) return;
  const child = serverChild;
  serverChild = null;
  ownsServer = false;

  try {
    child.kill();
  } catch {
    // already gone
  }
}

async function ensureServer() {
  if (!fs.existsSync(SERVER_ENTRY)) {
    throw new Error(`Missing editor server at ${SERVER_ENTRY}`);
  }

  const health = await serverHealth();

  if (health === 200) {
    ownsServer = false;
    return;
  }

  if (health !== 0) {
    throw new Error(
      `Port ${PORT} is already in use by another program (it answered HTTP ${health}).\n\nClose that program and start OpenCut again.`,
    );
  }

  startServer();

  if (!(await waitForServer({ timeoutMs: 60000 }))) {
    throw new Error(
      `The editor service did not start on ${ORIGIN}.\n\n${serverLog.slice(-1500)}`,
    );
  }
}

function isAppOrigin(url) {
  try {
    return new URL(url).origin === ORIGIN;
  } catch {
    return false;
  }
}

function openExternally(url) {
  if (url.startsWith("http://") || url.startsWith("https://")) {
    shell.openExternal(url);
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: "OpenCut",
    backgroundColor: "#0a0a0a",
    autoHideMenuBar: true,
    icon: path.join(__dirname, "icon.ico"),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternally(url);
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (isAppOrigin(url)) return;
    event.preventDefault();
    openExternally(url);
  });

  mainWindow.webContents.on("did-finish-load", () => {
    loadFailures = 0;
  });

  mainWindow.webContents.on(
    "did-fail-load",
    (event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || quitting) return;
      if (loadFailures < LOAD_ATTEMPTS) {
        loadFailures += 1;
        setTimeout(() => {
          mainWindow?.loadURL(`${ORIGIN}${START_PAGE}`).catch(() => {});
        }, 750);
        return;
      }

      dialog.showErrorBox(
        "OpenCut could not open the editor",
        `${errorDescription} (${errorCode})\n${validatedURL}\n\n${serverLog.slice(-1000)}`,
      );
    },
  );

  mainWindow.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    const isF12 = input.key === "F12";
    const isDevtools =
      input.control && input.shift && input.key.toLowerCase() === "i";
    if (isF12 || isDevtools) {
      mainWindow.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  // Show something immediately: the server needs 1-3s and a blank window in
  // that gap reads as a crash.
  mainWindow.loadURL(SPLASH_HTML);
}

async function openEditor() {
  try {
    await ensureServer();
  } catch (error) {
    dialog.showErrorBox("OpenCut could not start", String(error.message));
    app.quit();
    return;
  }

  if (!mainWindow) return;
  await mainWindow.loadURL(`${ORIGIN}${START_PAGE}`).catch(() => {});
}

async function runSmokeTest() {
  let report = "";
  let exitCode = 1;

  try {
    const preexisting = await serverHealth();
    if (preexisting !== 0) {
      throw new Error(
        `Smoke test needs a free port: something is already answering on ${PORT} (HTTP ${preexisting}).`,
      );
    }

    await ensureServer();
    // Dynamic routes render on first hit; give them room before calling it a miss.
    const root = await requestStatus("/", 15000);
    const projects = await requestStatus(START_PAGE, 15000);
    const editor = await requestStatus("/editor/smoke-project", 15000);
    report = [
      `origin: ${ORIGIN}`,
      `GET /: ${root}`,
      `GET ${START_PAGE}: ${projects}`,
      `GET /editor/[project_id]: ${editor}`,
      `server log: ${serverLog.slice(-1200)}`,
    ].join("\n");
    exitCode =
      root === 200 && projects === 200 && editor === 200 ? 0 : 1;
  } catch (error) {
    report = `smoke test failed: ${error.message}\n${serverLog.slice(-2000)}`;
  }

  fs.writeFileSync(SMOKE_LOG, `${report}\n`);
  stopServer();
  app.exit(exitCode);
}

const hasSingleInstanceLock = SMOKE_TEST || app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  Menu.setApplicationMenu(null);

  app.whenReady().then(async () => {
    if (SMOKE_TEST) {
      await runSmokeTest();
      return;
    }

    createWindow();
    await openEditor();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
        void openEditor();
      }
    });
  });

  app.on("window-all-closed", () => {
    quitting = true;
    stopServer();
    app.quit();
  });

  app.on("before-quit", () => {
    quitting = true;
    stopServer();
  });
}
