// Small popup menus: the sidebar's right-click menu, the ＋ button, the
// folder footer.

export interface MenuItem {
  label: string;
  shortcut?: string;
  danger?: boolean;
  action: () => void;
}

let open: { element: HTMLElement; close: () => void } | null = null;

export function closeMenu() {
  open?.close();
}

/** Shows a menu with its top-left corner at (x, y), kept inside the window. */
export function showMenu(items: MenuItem[], x: number, y: number) {
  closeMenu();

  const menu = document.createElement("div");
  menu.className = "menu";
  menu.setAttribute("role", "menu");
  for (const item of items) {
    const button = document.createElement("button");
    button.className = item.danger ? "menu-item danger" : "menu-item";
    button.setAttribute("role", "menuitem");
    const label = document.createElement("span");
    label.textContent = item.label;
    button.append(label);
    if (item.shortcut) {
      const shortcut = document.createElement("span");
      shortcut.className = "menu-shortcut";
      shortcut.textContent = item.shortcut;
      button.append(shortcut);
    }
    button.addEventListener("click", () => {
      close();
      item.action();
    });
    menu.append(button);
  }
  document.body.append(menu);

  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(x, window.innerWidth - rect.width - 8)}px`;
  menu.style.top = `${Math.min(y, window.innerHeight - rect.height - 8)}px`;

  const onPointer = (event: MouseEvent) => {
    if (!menu.contains(event.target as Node)) close();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  };
  const close = () => {
    menu.remove();
    document.removeEventListener("mousedown", onPointer, true);
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("blur", close);
    if (open?.element === menu) open = null;
  };
  // Listen from the next tick, so the click that opened the menu doesn't
  // close it again.
  setTimeout(() => {
    document.addEventListener("mousedown", onPointer, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", close);
  });
  open = { element: menu, close };
}
