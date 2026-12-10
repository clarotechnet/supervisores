import { filterPopoverPosition } from "@/lib/filter-popover";
import type { ReferenceEnvironment } from "./reference-types";

interface Picker {
  root: HTMLElement;
  trigger: HTMLElement;
  menu: HTMLElement;
  minWidth: number;
  heightLimit: number;
  isOpen: () => boolean;
  setOpen: (open: boolean) => void;
}

/** Keep the menus inside the visible part of the scrolling TC tools panel. */
export function referenceTCFilterMenus(panel: HTMLElement, environment: ReferenceEnvironment) {
  const { document, window, ResizeObserver, requestAnimationFrame } = environment;
  const viewport = panel.ownerDocument.documentElement;
  const pickers: Picker[] = [];
  const close = (picker: Picker) => {
    picker.setOpen(false);
    picker.trigger.setAttribute("aria-expanded", "false");
    picker.menu.removeAttribute("data-positioned");
    for (const property of ["top", "left", "width", "max-height"]) {
      picker.menu.style.removeProperty(property);
    }
  };
  const closeAll = () => pickers.forEach(close);

  const place = (picker: Picker) => {
    if (!picker.isOpen()) return;
    if (panel.hidden) {
      close(picker);
      return;
    }
    const outer = panel.getBoundingClientRect();
    const left = Math.max(0, outer.left + panel.clientLeft);
    const top = Math.max(0, outer.top + panel.clientTop);
    const right = Math.min(viewport.clientWidth, outer.left + panel.clientLeft + panel.clientWidth);
    const bottom = Math.min(
      viewport.clientHeight,
      outer.top + panel.clientTop + panel.clientHeight,
    );
    const anchor = picker.trigger.getBoundingClientRect();
    if (
      anchor.bottom <= top ||
      anchor.top >= bottom ||
      anchor.right <= left ||
      anchor.left >= right
    ) {
      close(picker);
      return;
    }

    const width = Math.min(Math.max(anchor.width, picker.minWidth), Math.max(0, right - left - 16));
    picker.menu.style.width = `${width}px`;
    const height = Math.min(
      picker.heightLimit,
      picker.menu.scrollHeight + picker.menu.offsetHeight - picker.menu.clientHeight,
    );
    const placement = filterPopoverPosition(
      { left: anchor.left - left, top: anchor.top - top, bottom: anchor.bottom - top },
      { width, height },
      { width: right - left, height: bottom - top },
    );
    if (width < 40 || placement.maxHeight < 24) {
      close(picker);
      return;
    }

    // Translate the bounded viewport coordinates back to the positioned picker.
    const origin = picker.root.getBoundingClientRect();
    picker.menu.style.left = `${left + placement.left - origin.left - picker.root.clientLeft}px`;
    picker.menu.style.top = `${top + placement.top - origin.top - picker.root.clientTop}px`;
    picker.menu.style.maxHeight = `${Math.min(height, placement.maxHeight)}px`;
    picker.menu.setAttribute("data-positioned", "");
  };
  const show = (picker: Picker) => {
    pickers.forEach((other) => {
      if (other !== picker && other.isOpen()) close(other);
    });
    picker.setOpen(true);
    picker.trigger.setAttribute("aria-expanded", "true");
    place(picker);
  };
  const register = (picker: Picker) => {
    picker.menu.classList.add("tc-bounded-filter-menu");
    if (!picker.menu.id) picker.menu.id = `${picker.root.id}Options`;
    picker.trigger.setAttribute("aria-controls", picker.menu.id);
    picker.trigger.setAttribute("aria-expanded", "false");
    pickers.push(picker);
  };

  for (const root of panel.querySelectorAll<HTMLElement>(".multi")) {
    const trigger = root.querySelector<HTMLElement>(".multi-btn");
    const menu = root.querySelector<HTMLElement>(".multi-menu");
    if (!trigger || !menu) continue;
    const picker = {
      root,
      trigger,
      menu,
      minWidth: 0,
      heightLimit: 300,
      isOpen: () => root.classList.contains("open"),
      setOpen: (open: boolean) => root.classList.toggle("open", open),
    };
    register(picker);
    trigger.addEventListener("click", () => {
      if (picker.isOpen()) close(picker);
      else show(picker);
    });
  }
  const month = panel.querySelector<HTMLDetailsElement>("#tcMonthPicker");
  const summary = month?.querySelector<HTMLElement>("summary");
  const monthMenu = month?.querySelector<HTMLElement>("#tcMonthOptions");
  if (month && summary && monthMenu) {
    const picker = {
      root: month,
      trigger: summary,
      menu: monthMenu,
      minWidth: 200,
      heightLimit: 280,
      isOpen: () => month.open,
      setOpen: (open: boolean) => {
        month.open = open;
      },
    };
    register(picker);
    month.addEventListener("toggle", () => {
      if (month.open) show(picker);
      else close(picker);
    });
  }

  let scheduled = false;
  const reposition = () => {
    if (scheduled || !pickers.some((picker) => picker.isOpen())) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      pickers.forEach(place);
    });
  };
  const outside = (event: Event) => {
    const path = event.composedPath();
    pickers.forEach((picker) => {
      if (picker.isOpen() && !path.includes(picker.root)) close(picker);
    });
  };
  window.addEventListener("pointerdown", outside, true);
  window.addEventListener("click", outside, true);
  window.addEventListener("resize", reposition);
  panel.addEventListener("scroll", reposition);
  panel.addEventListener("change", reposition);
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape") return;
      const open = pickers.find((picker) => picker.isOpen());
      if (!open) return;
      close(open);
      open.trigger.focus({ preventScroll: true });
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
  const observer = new ResizeObserver(reposition);
  observer.observe(panel);
  pickers.forEach((picker) => observer.observe(picker.trigger));
  // Scoped window listeners, observers and animation frames are released by referenceScope.
  return { closeAll, reposition };
}
