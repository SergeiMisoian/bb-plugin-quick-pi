/**
 * "PP": two quick presses of the P key open Quick Pi inside BB, but only
 * where a bare P cannot be text: not in fields, editors, terminals, frames or
 * dialogs. It only listens; ordinary typing and BB's own commands are untouched.
 */

export const QUICK_DOUBLE_TAP_MS = 320;

/** Where a plain P belongs to something else (typing, a terminal, an open dialog). */
export function blocksDoubleTap(element: Element | null): boolean {
  if (!element || element === document.body || element === document.documentElement) return false;
  if (element instanceof HTMLIFrameElement) return true;
  if (element instanceof HTMLElement && element.isContentEditable) return true;
  return element.closest(
    'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"], [role="combobox"], [role="searchbox"], '
    + '.xterm, [data-terminal], dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]',
  ) !== null;
}

function isBareP(event: KeyboardEvent) {
  return event.code === "KeyP" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
}

/**
 * Watch `target` for P, P within the window and call `onDoubleTap`. Any other
 * key, a held key, composition, a focus change or a click resets it. Returns
 * a function that stops watching.
 */
export function watchDoubleTap(target: Window, onDoubleTap: () => void, now: () => number = () => performance.now()) {
  let first: number | null = null;
  const reset = () => { first = null; };
  function onKeyDown(event: KeyboardEvent) {
    // Bubble phase, observe only: a P some BB control already handled is not ours.
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat || !isBareP(event)
      || blocksDoubleTap(event.target instanceof Element ? event.target : null)
      || blocksDoubleTap(document.activeElement)) {
      reset();
      return;
    }
    const time = now();
    if (first !== null && time - first <= QUICK_DOUBLE_TAP_MS) {
      reset();
      onDoubleTap();
      return;
    }
    first = time;
  }
  target.addEventListener("keydown", onKeyDown);
  target.addEventListener("focusin", reset);
  target.addEventListener("pointerdown", reset);
  target.addEventListener("blur", reset);
  return () => {
    target.removeEventListener("keydown", onKeyDown);
    target.removeEventListener("focusin", reset);
    target.removeEventListener("pointerdown", reset);
    target.removeEventListener("blur", reset);
  };
}
