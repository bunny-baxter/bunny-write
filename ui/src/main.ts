import "./styles.css";
import { listen } from "@tauri-apps/api/event";
import { open as chooseDirectory } from "@tauri-apps/plugin-dialog";
import { api } from "./api";
import { App } from "./app";

let app: App | null = null;

// Closing the window or quitting waits for this: save, then really quit.
void listen("flush-before-quit", async () => {
  try {
    await app?.leave();
  } finally {
    await api.quit();
  }
});

async function startApp(folder: string) {
  document.getElementById("welcome")!.hidden = true;
  document.getElementById("app")!.hidden = false;
  app ??= new App();
  // For the BUNNY_EVAL test hook (see CLAUDE.md).
  if (import.meta.env.DEV) (window as unknown as { bunny: App }).bunny = app;
  await app.start(folder);
}

function showWelcome() {
  const welcome = document.getElementById("welcome")!;
  const error = welcome.querySelector<HTMLElement>(".welcome-error")!;
  welcome.hidden = false;
  welcome.querySelector("button")!.addEventListener("click", async () => {
    const path = await chooseDirectory({ directory: true, title: "Choose a folder for your notes" });
    if (typeof path !== "string") return;
    try {
      await startApp(await api.openFolder(path));
    } catch (err) {
      error.textContent = String(err);
    }
  });
}

async function boot() {
  const folder = await api.currentFolder();
  if (folder) await startApp(folder);
  else showWelcome();
}

void boot();
