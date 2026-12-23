// The app: ties the sidebar and editor to the backend.
//
// Saving is automatic. Edits mark the open document dirty and a short timer
// writes it; leaving the document, the window losing focus, or quitting writes
// it at once. All writes go through one queue so they land in order — a
// rename and the save after it must not cross.

import { listen } from "@tauri-apps/api/event";
import { writeHtml } from "@tauri-apps/plugin-clipboard-manager";
import { open as choosePath } from "@tauri-apps/plugin-dialog";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { type Doc, type Kind, type Listing, type Summary, type VaultChanged, api, isExternal } from "./api";
import { Editor } from "./editor/editor";
import { addDayLabel, dateHeaders, nextJournalDay } from "./editor/journal";
import { showMenu } from "./menu";
import { Sidebar } from "./sidebar";

interface Session {
  /** Updated in place when a rename moves the file. */
  id: string;
  kind: Kind;
  /** The title the file is named after; an external file's name. */
  savedTitle: string;
}

const SAVE_DELAY_MS = 400;

function $<T extends HTMLElement>(selector: string): T {
  return document.querySelector<T>(selector)!;
}

/** Titles compare the way the backend stores them. */
function normalizeTitle(title: string): string {
  return title.split(/\s+/).filter(Boolean).join(" ") || "Untitled";
}

export class App {
  private readonly editor: Editor;
  private readonly sidebar: Sidebar;
  private readonly title = $<HTMLTextAreaElement>("#title");
  private readonly addDayButton = $<HTMLButtonElement>("#add-day");
  private readonly docPane = $("#doc");
  private readonly emptyPane = $("#empty");
  private readonly scroller = $("#scroller");
  private readonly toastEl = $("#toast");

  private folder = "";
  private listing: Listing = { pinned: [], all: [], lastOpened: null, external: [] };
  private session: Session | null = null;
  private dirty = false;
  private saveTimer: number | undefined;
  private dayTimer: number | undefined;
  private toastTimer: number | undefined;
  private queue: Promise<void> = Promise.resolve();

  constructor() {
    this.editor = new Editor($("#editor"), {
      onChange: () => this.changed(),
      openUrl: (url) => void openUrl(url).catch((err) => this.toast(String(err))),
    });

    this.sidebar = new Sidebar($("#sidebar"), {
      open: (id, select) => void this.open(id, select),
      showDocumentMenu: (doc, x, y) => this.showDocumentMenu(doc, x, y),
      closeExternal: (doc) => void this.closeExternal(doc),
      showExternalMenu: (doc, x, y) => this.showExternalMenu(doc, x, y),
      showFolderMenu: (x, y) => this.showFolderMenu(x, y),
      leaveSearch: () => (this.session ? this.editor.focus() : undefined),
    });

    this.title.addEventListener("input", () => {
      this.fitTitle();
      this.changed();
    });
    this.title.addEventListener("keydown", (event) => {
      const atEnd = this.title.selectionStart === this.title.value.length;
      if (event.key === "Enter" || (event.key === "ArrowDown" && atEnd)) {
        event.preventDefault();
        this.editor.focus();
      }
    });
    this.title.addEventListener("blur", () => void this.commitTitle());
    // The title wraps to fit the window, so its height follows its width and
    // the font, which can arrive after the first layout.
    let titleWidth = 0;
    new ResizeObserver(() => {
      if (this.title.clientWidth === titleWidth) return;
      titleWidth = this.title.clientWidth;
      this.fitTitle();
    }).observe(this.title);
    document.fonts.addEventListener("loadingdone", () => this.fitTitle());

    this.addDayButton.addEventListener("click", () => this.editor.addDay(new Date()));

    // A click in the margins around the text acts as a click at the nearest
    // point of the text, so it can also start a drag selection: the editor
    // gets the mousedown there, and follows the mouse from then on.
    this.scroller.addEventListener("mousedown", (event) => {
      if (event.target !== this.scroller && event.target !== this.docPane) return;
      if (!this.session) return;
      event.preventDefault();
      const content = this.editor.view.contentDOM;
      const rect = content.getBoundingClientRect();
      const x = Math.min(Math.max(event.clientX, rect.left + 1), rect.right - 1);
      const y = Math.min(Math.max(event.clientY, rect.top + 1), rect.bottom - 1);
      content.dispatchEvent(new MouseEvent("mousedown", { ...pick(event), clientX: x, clientY: y }));
    });

    for (const button of document.querySelectorAll<HTMLButtonElement>("[data-create]")) {
      button.addEventListener("click", () => void this.create(button.dataset.create as Kind));
    }

    window.addEventListener("keydown", (event) => this.onGlobalKey(event), true);
    window.addEventListener("blur", () => void this.flush());

    // While ⌘ is held, links show they can be clicked.
    const metaDown = (on: boolean) => document.body.classList.toggle("meta-down", on);
    window.addEventListener("keydown", (event) => metaDown(event.metaKey));
    window.addEventListener("keyup", (event) => metaDown(event.metaKey));
    window.addEventListener("blur", () => metaDown(false));
    window.addEventListener("focus", () => this.updateAddDay());

    void listen<string>("menu", ({ payload }) => this.onMenu(payload));
    void listen<VaultChanged>("vault-changed", ({ payload }) => void this.onVaultChanged(payload));
  }

  async start(folder: string) {
    this.folder = folder;
    this.session = null;
    this.sidebar.setFolder(folder);
    this.sidebar.clearSearch();
    await this.refreshList();
    if (!(await this.openNext())) this.showEmpty();
  }

  /** Opens the note that was open last, if there is any note. */
  private async openNext(): Promise<boolean> {
    const next = this.listing.lastOpened ?? this.listing.pinned[0]?.id ?? this.listing.all[0]?.id;
    if (next) await this.open(next);
    return next !== undefined;
  }

  /** Saves everything, including a pending rename. */
  async leave() {
    await this.commitTitle();
    await this.flush();
  }

  // -------------------------------------------------------------------------
  // Opening and showing documents

  async open(id: string, select?: { from: number; to: number }) {
    if (this.session?.id !== id) {
      await this.leave();
      let doc: Doc;
      try {
        doc = await api.open(id);
      } catch (err) {
        this.toast(String(err));
        await this.refreshList();
        return;
      }
      this.show(doc);
      await this.refreshList();
    }
    if (select) this.editor.select(select.from, select.to);
    this.editor.focus();
  }

  private show(doc: Doc) {
    clearTimeout(this.saveTimer);
    this.dirty = false;
    this.session = { id: doc.id, kind: doc.kind, savedTitle: doc.title };
    this.emptyPane.hidden = true;
    this.docPane.hidden = false;
    this.title.value = doc.title;
    // An external file keeps its name.
    const external = isExternal(doc.id);
    this.title.readOnly = external;
    this.title.title = external ? doc.id : "";
    this.fitTitle();
    this.editor.load(doc.body, { journal: doc.kind === "journal", external });
    this.scroller.scrollTop = 0;
    this.updateAddDay();
    this.sidebar.setActive(doc.id);
  }

  private showEmpty() {
    this.session = null;
    this.dirty = false;
    this.docPane.hidden = true;
    this.emptyPane.hidden = false;
    this.sidebar.setActive(null);
  }

  private async refreshList(): Promise<Listing> {
    try {
      this.listing = await api.list();
    } catch (err) {
      this.toast(String(err));
    }
    this.sidebar.setListing(this.listing);
    this.sidebar.setActive(this.session?.id ?? null);
    return this.listing;
  }

  private fitTitle() {
    this.title.style.height = "auto";
    this.title.style.height = `${this.title.scrollHeight}px`;
  }

  // -------------------------------------------------------------------------
  // Saving

  private changed() {
    if (!this.session) return;
    this.dirty = true;
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.flush(), SAVE_DELAY_MS);
    clearTimeout(this.dayTimer);
    this.dayTimer = window.setTimeout(() => this.updateAddDay(), 150);
  }

  private enqueue(task: () => Promise<unknown>): Promise<void> {
    this.queue = this.queue.then(task).then(
      () => {},
      (err) => this.toast(String(err)),
    );
    return this.queue;
  }

  flush(): Promise<void> {
    clearTimeout(this.saveTimer);
    const session = this.session;
    if (!this.dirty || !session) return this.queue;
    this.dirty = false;
    const title = this.title.value;
    const body = this.editor.text;
    return this.enqueue(async () => {
      const summary = await api.save(session.id, title, body);
      if (isExternal(summary.id)) return;
      this.sidebar.retitle(summary.id, summary.title);
      // The list runs most recently edited first, so an edit can move it.
      const pinned = this.listing.pinned.some((d) => d.id === summary.id);
      if (!pinned && this.listing.all[0]?.id !== summary.id) await this.refreshList();
    });
  }

  /** Renames the file once the title is finished being edited. */
  private commitTitle(): Promise<void> {
    const session = this.session;
    if (!session || isExternal(session.id)) return this.queue;
    const title = normalizeTitle(this.title.value);
    if (title === session.savedTitle) return this.queue;
    void this.flush();
    return this.enqueue(async () => {
      const summary = await api.rename(session.id, title);
      session.id = summary.id;
      session.savedTitle = summary.title;
      if (this.session === session) {
        if (document.activeElement !== this.title) this.title.value = summary.title;
        this.fitTitle();
      }
      await this.refreshList();
    });
  }

  // -------------------------------------------------------------------------
  // Journals

  private updateAddDay() {
    const journal = this.session?.kind === "journal";
    this.addDayButton.hidden = !journal;
    if (!journal) return;
    const today = new Date();
    const next = nextJournalDay(dateHeaders(this.editor.text).map((h) => h.date), today);
    this.addDayButton.querySelector(".label")!.textContent = addDayLabel(next, today);
  }

  // -------------------------------------------------------------------------
  // Creating, pinning, renaming, deleting

  async create(kind: Kind) {
    await this.leave();
    let doc: Doc;
    try {
      doc = await api.create(kind);
    } catch (err) {
      this.toast(String(err));
      return;
    }
    this.sidebar.clearSearch();
    this.show(doc);
    await this.refreshList();
    this.title.focus();
    this.title.select();
  }

  private async setPinned(id: string, pinned: boolean) {
    try {
      await api.setPinned(id, pinned);
    } catch (err) {
      this.toast(String(err));
    }
    await this.refreshList();
  }

  private async renameFromMenu(id: string) {
    await this.open(id);
    this.title.focus();
    this.title.select();
  }

  private async remove(doc: Summary) {
    const current = this.session?.id === doc.id;
    if (current) await this.leave();
    await this.queue;
    try {
      await api.remove(doc.id);
    } catch (err) {
      this.toast(String(err));
      return;
    }
    if (this.session?.id === doc.id) this.showEmpty();
    await this.refreshList();
    this.sidebar.refreshSearch();
    if (current) await this.openNext();
    this.toast(`Moved “${doc.title}” to the Trash`);
  }

  private showDocumentMenu(doc: Summary, x: number, y: number) {
    const pinned = this.listing.pinned.some((d) => d.id === doc.id);
    showMenu(
      [
        { label: pinned ? "Unpin" : "Pin", action: () => void this.setPinned(doc.id, !pinned) },
        { label: "Rename", action: () => void this.renameFromMenu(doc.id) },
        { label: "Delete", danger: true, action: () => void this.remove(doc) },
      ],
      x,
      y,
    );
  }

  // -------------------------------------------------------------------------
  // Files from outside the notes folder

  private async openExternal() {
    const path = await choosePath({
      title: "Open a markdown file",
      filters: [{ name: "Markdown", extensions: ["md", "markdown"] }],
    });
    if (typeof path !== "string") return;
    try {
      const id = await api.openExternal(path);
      this.sidebar.clearSearch();
      await this.open(id);
    } catch (err) {
      this.toast(String(err));
    }
  }

  /** Takes a file off the list, saving it first. */
  private async closeExternal(doc: Summary) {
    const current = this.session?.id === doc.id;
    if (current) await this.leave();
    await this.queue;
    try {
      await api.closeExternal(doc.id);
    } catch (err) {
      this.toast(String(err));
    }
    if (this.session?.id === doc.id) this.showEmpty();
    await this.refreshList();
    if (current) await this.openNext();
  }

  private showExternalMenu(doc: Summary, x: number, y: number) {
    showMenu(
      [
        { label: "Show in Finder", action: () => void revealItemInDir(doc.id) },
        { label: "Close", action: () => void this.closeExternal(doc) },
      ],
      x,
      y,
    );
  }

  // -------------------------------------------------------------------------
  // Copying for other apps

  private async copyFor(target: "slack" | "docs") {
    if (!this.session) return;
    const what = this.editor.hasSelection ? "Copied" : "Copied the whole document";
    const { html, text } = this.editor.clip(target);
    if (!text) return;
    try {
      await writeHtml(html, text);
      this.toast(`${what} for ${target === "slack" ? "Slack" : "Google Docs"}`);
    } catch (err) {
      this.toast(String(err));
    }
  }

  /** Our items in the menu bar; the ids are from src/main.rs. */
  private onMenu(id: string) {
    if (id === "open-external") void this.openExternal();
    else if (id === "copy-for-slack") void this.copyFor("slack");
    else if (id === "copy-for-docs") void this.copyFor("docs");
  }

  // -------------------------------------------------------------------------
  // The notes folder

  private showFolderMenu(x: number, y: number) {
    showMenu(
      [
        { label: "Show in Finder", action: () => void revealItemInDir(this.folder) },
        { label: "Change folder…", action: () => void this.chooseFolder() },
      ],
      x,
      y,
    );
  }

  private async chooseFolder() {
    const path = await choosePath({ directory: true, title: "Choose your notes folder" });
    if (typeof path !== "string") return;
    await this.leave();
    try {
      await this.start(await api.openFolder(path));
    } catch (err) {
      this.toast(String(err));
    }
  }

  // -------------------------------------------------------------------------
  // Outside changes and shortcuts

  private async onVaultChanged(change: VaultChanged) {
    await this.refreshList();
    this.sidebar.refreshSearch();
    const session = this.session;
    if (!session) return;

    if (change.removed.includes(session.id)) {
      this.showEmpty();
      this.toast(`“${session.savedTitle}” was removed outside the app`);
      await this.openNext();
      return;
    }

    if (change.changed.includes(session.id)) {
      // Unsaved edits here win; they'll overwrite the file shortly.
      await this.queue;
      if (this.dirty || this.session !== session) return;
      try {
        const doc = await api.open(session.id);
        if (this.dirty || this.session !== session) return;
        this.editor.replaceFromDisk(doc.body);
        if (document.activeElement !== this.title) {
          this.title.value = doc.title;
          session.savedTitle = doc.title;
          this.fitTitle();
        }
        this.updateAddDay();
      } catch (err) {
        this.toast(String(err));
      }
    }
  }

  private onGlobalKey(event: KeyboardEvent) {
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === "k" && !event.shiftKey) {
      event.preventDefault();
      this.sidebar.focusSearch();
    } else if (key === "n") {
      event.preventDefault();
      void this.create(event.shiftKey ? "journal" : "document");
    }
  }

  toast(message: string) {
    this.toastEl.textContent = message;
    this.toastEl.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => (this.toastEl.hidden = true), 4000);
  }
}

/** The parts of a mouse event needed to pass it on as another. */
function pick(event: MouseEvent): MouseEventInit {
  const { button, buttons, detail, shiftKey, metaKey, altKey, ctrlKey, screenX, screenY } = event;
  return {
    bubbles: true,
    cancelable: true,
    view: window,
    button,
    buttons,
    detail,
    shiftKey,
    metaKey,
    altKey,
    ctrlKey,
    screenX,
    screenY,
  };
}
