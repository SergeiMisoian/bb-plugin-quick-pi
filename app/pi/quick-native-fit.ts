/**
 * Geometry for the macOS Quick Pi window. The window is transparent: it holds
 * the same card as BB's overlay, inset so the card's shadow has room, and,
 * while the model picker is open, the picker's menu below it. Everything else
 * stays see-through, so the window only needs to be as tall as those two.
 */

/** Transparent margin around the card (room for its shadow); `p-4` on the window page. */
export const QUICK_WINDOW_INSET = 16;
/** Gap between the model trigger and its menu (the menu's `sideOffset`). */
export const QUICK_MENU_OFFSET = 6;
/** Space kept below the menu (the menu's `collisionPadding`). */
export const QUICK_MENU_EDGE = 10;

const px = (value: string) => Number.parseFloat(value) || 0;

/**
 * Height the model menu needs to show itself fully: its fixed parts plus the
 * results list up to the list's own max-height. Measured from the parts,
 * because the rendered menu may currently be squeezed by a short window.
 */
export function menuNaturalHeight(menu: HTMLElement): number {
  const style = getComputedStyle(menu);
  let height = px(style.paddingTop) + px(style.paddingBottom) + px(style.borderTopWidth) + px(style.borderBottomWidth);
  for (const child of Array.from(menu.children)) {
    if (!(child instanceof HTMLElement)) continue;
    const childStyle = getComputedStyle(child);
    if (childStyle.position === "absolute" || childStyle.position === "fixed") continue;
    const margins = px(childStyle.marginTop) + px(childStyle.marginBottom);
    if (child.dataset.piModelResults !== undefined) {
      const max = px(childStyle.maxHeight) || Number.POSITIVE_INFINITY;
      height += Math.min(child.scrollHeight, max) + margins;
    } else {
      height += child.offsetHeight + margins;
    }
  }
  return height;
}

export interface QuickWindowLayout {
  /** Top of the card in the window (its inset). */
  cardTop: number;
  /** The card's full natural height, including a transcript's whole content. */
  cardHeight: number;
  /** The open model menu, if any: where its trigger ends and how tall the menu wants to be. */
  menu: { triggerBottom: number; height: number } | null;
}

/** Content height the window should have: the card, or the card and the menu below its trigger. */
export function quickWindowHeight({ cardTop, cardHeight, menu }: QuickWindowLayout): number {
  const card = cardTop + cardHeight + QUICK_WINDOW_INSET;
  if (!menu) return Math.ceil(card);
  return Math.ceil(Math.max(card, menu.triggerBottom + QUICK_MENU_OFFSET + menu.height + QUICK_MENU_EDGE));
}
