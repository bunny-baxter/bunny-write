// The navigator: search box, pinned documents, all documents, and search
// results in place of the lists while there is a query. Files from outside the
// notes folder get a list of their own while any are open.

import { type Hit, type Kind, type Listing, type Snippet, type Summary, api } from "./api";

export interface SidebarHooks {
  open(id: string, select?: { from: number; to: number }): void;
  showDocumentMenu(doc: Summary, x: number, y: number): void;
  showExternalMenu(doc: Summary, x: number, y: number): void;
  closeExternal(doc: Summary): void;
  showFolderMenu(x: number, y: number): void;
  /** Esc in the search box: hand focus back to the editor. */
  leaveSearch(): void;
}

const CLOSE_ICON = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 4.5 7 7m0-7-7 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;

const JOURNAL_ICON = `<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="3" width="11" height="10.5" rx="2" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M2.5 6.5h11M5.5 1.8v2.4M10.5 1.8v2.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>`;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function icon(kind: Kind): HTMLElement {
  const span = element("span", "doc-icon");
  if (kind === "journal") span.innerHTML = JOURNAL_ICON;
  return span;
}

export class Sidebar {
  private readonly search: HTMLInputElement;
  private readonly nav: HTMLElement;
  private readonly folderLabel: HTMLElement;
  private listing: Listing = { pinned: [], all: [], lastOpened: null, external: [] };
  private activeId: string | null = null;

  private query = "";
  private results: Hit[] = [];
  private selected = 0;
  private searchSeq = 0;
  private searchTimer: number | undefined;

  constructor(root: HTMLElement, private readonly hooks: SidebarHooks) {
    this.search = root.querySelector("#search")!;
    this.nav = root.querySelector("#nav")!;
    this.folderLabel = root.querySelector("#folder-name")!;

    this.search.addEventListener("input", () => this.onQuery());
    this.search.addEventListener("keydown", (event) => this.onSearchKey(event));

    const folder = root.querySelector<HTMLButtonElement>("#folder")!;
    folder.addEventListener("click", () => {
      const rect = folder.getBoundingClientRect();
      this.hooks.showFolderMenu(rect.left + 8, rect.top - 80);
    });
  }

  setFolder(path: string) {
    const name = path.split("/").filter(Boolean).pop() ?? path;
    this.folderLabel.textContent = name;
    this.folderLabel.parentElement!.title = path;
  }

  setListing(listing: Listing) {
    this.listing = listing;
    if (!this.query) this.render();
  }

  setActive(id: string | null) {
    this.activeId = id;
    for (const item of this.nav.querySelectorAll<HTMLElement>(".doc-item")) {
      item.classList.toggle("active", item.dataset.id === id);
    }
  }

  /** Shows a new title for a document without waiting for a refresh. */
  retitle(id: string, title: string) {
    for (const list of [this.listing.pinned, this.listing.all]) {
      const doc = list.find((d) => d.id === id);
      if (doc) doc.title = title;
    }
    for (const item of this.nav.querySelectorAll<HTMLElement>(".doc-item")) {
      if (item.dataset.id === id) item.querySelector(".doc-title")!.textContent = title || "Untitled";
    }
  }

  focusSearch() {
    this.search.focus();
    this.search.select();
  }

  clearSearch() {
    if (!this.query && !this.search.value) return;
    this.search.value = "";
    this.query = "";
    this.results = [];
    this.render();
  }

  /** Runs the current query again, e.g. after documents changed. */
  refreshSearch() {
    if (this.query) this.runSearch();
  }

  private onQuery() {
    clearTimeout(this.searchTimer);
    this.searchTimer = window.setTimeout(() => this.runSearch(), 60);
  }

  private async runSearch() {
    const query = this.search.value.trim();
    this.query = query;
    if (!query) {
      this.results = [];
      this.render();
      return;
    }
    const seq = ++this.searchSeq;
    const results = await api.search(query).catch(() => []);
    if (seq !== this.searchSeq) return;
    this.results = results;
    this.selected = 0;
    this.render();
  }

  private onSearchKey(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      this.clearSearch();
      this.hooks.leaveSearch();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!this.results.length) return;
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      this.selected = (this.selected + step + this.results.length) % this.results.length;
      this.render();
    } else if (event.key === "Enter") {
      event.preventDefault();
      // Typing faster than the debounce: search now, then open.
      clearTimeout(this.searchTimer);
      const pending = this.search.value.trim() !== this.query ? this.runSearch() : Promise.resolve();
      pending.then(() => {
        const hit = this.results[this.selected];
        if (hit) this.openHit(hit);
      });
    }
  }

  /** Opens a result: at the given snippet, or for a body-only match at its
   * first snippet, or for a title match at the top. */
  private openHit(hit: Hit, snippet?: Snippet) {
    const target = snippet ?? (hit.titleMatch ? undefined : hit.snippets[0]);
    this.hooks.open(hit.id, target && { from: target.from, to: target.to });
  }

  private render() {
    this.nav.replaceChildren();
    if (this.query) {
      this.renderResults();
      return;
    }
    if (this.listing.pinned.length) {
      this.nav.append(element("h2", "nav-heading", "Pinned"));
      this.nav.append(this.renderList(this.listing.pinned));
    }
    if (this.listing.external.length) {
      this.nav.append(element("h2", "nav-heading", "External files"));
      this.nav.append(this.renderExternal(this.listing.external));
    }
    this.nav.append(element("h2", "nav-heading", "All documents"));
    if (this.listing.all.length) {
      this.nav.append(this.renderList(this.listing.all));
    } else {
      this.nav.append(element("p", "nav-empty", this.listing.pinned.length ? "Everything is pinned." : "No documents yet."));
    }
  }

  private renderList(docs: Summary[]): HTMLElement {
    const list = element("ul", "doc-list");
    for (const doc of docs) list.append(this.renderItem(doc, (x, y) => this.hooks.showDocumentMenu(doc, x, y)));
    return list;
  }

  private renderItem(doc: Summary, showMenu: (x: number, y: number) => void): HTMLElement {
    const item = element("li", "doc-item");
    item.dataset.id = doc.id;
    item.classList.toggle("active", doc.id === this.activeId);
    item.append(icon(doc.kind), element("span", "doc-title", doc.title || "Untitled"));
    item.addEventListener("click", () => this.hooks.open(doc.id));
    item.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      showMenu(event.clientX, event.clientY);
    });
    return item;
  }

  /** External files show the folder they're in, as names like README.md
   * repeat, and a button to close them. */
  private renderExternal(docs: Summary[]): HTMLElement {
    const list = element("ul", "doc-list");
    for (const doc of docs) {
      const item = this.renderItem(doc, (x, y) => this.hooks.showExternalMenu(doc, x, y));
      item.title = doc.id;
      const folder = doc.id.split(/[\\/]/).slice(-2, -1)[0];
      if (folder) item.querySelector(".doc-title")!.append(element("span", "doc-folder", folder));
      const close = element("button", "doc-close");
      close.innerHTML = CLOSE_ICON;
      close.title = "Close";
      close.setAttribute("aria-label", `Close ${doc.title}`);
      close.addEventListener("click", (event) => {
        event.stopPropagation();
        this.hooks.closeExternal(doc);
      });
      item.append(close);
      list.append(item);
    }
    return list;
  }

  private renderResults() {
    if (!this.results.length) {
      this.nav.append(element("p", "nav-empty", "No matches."));
      return;
    }
    const list = element("ul", "results");
    this.results.forEach((hit, index) => {
      const item = element("li", "result");
      item.classList.toggle("selected", index === this.selected);
      const head = element("div", "result-head");
      head.append(icon(hit.kind), element("span", "result-title", hit.title || "Untitled"));
      head.addEventListener("click", () => this.openHit(hit));
      item.append(head);

      for (const snippet of hit.snippets) {
        const line = element("div", "result-snippet");
        line.append(snippet.before, element("mark", undefined, snippet.matched), snippet.after);
        line.addEventListener("click", () => this.openHit(hit, snippet));
        item.append(line);
      }
      list.append(item);
    });
    this.nav.append(list);
    list.querySelector(".selected")?.scrollIntoView({ block: "nearest" });
  }
}
