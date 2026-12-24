import { type KeyboardEvent, type ReactNode, useEffect, useRef } from "react";
import { useGame } from "@arraona/shared";

const FOCUSABLE = "button:not(:disabled), a[href], input:not(:disabled), [tabindex='0']";

/** Radios share one tab stop: the checked one. */
function tabStops(dialog: HTMLElement): HTMLElement[] {
  return [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (element) => !(element instanceof HTMLInputElement && element.type === "radio" && !element.checked),
  );
}

/** For dialogs over a running game: frees the mouse while mounted and hands it back to whoever had it. */
export function usePointerRelease() {
  useEffect(() => {
    const owner = document.pointerLockElement;
    if (!owner) return;
    document.exitPointerLock();
    return () => {
      if (useGame.getState().phase !== "playing") return;
      // The browser may refuse to lock again right after Escape; a click on the scene then does it.
      void owner.requestPointerLock()?.catch(() => undefined);
    };
  }, []);
}

interface DialogProps {
  label: string;
  className: string;
  onClose: () => void;
  /** Runs before the dialog's own handling. */
  onKeyDown?: (event: KeyboardEvent<HTMLDialogElement>) => void;
  children: ReactNode;
}

/** Native modal: the page behind is inert, Tab cycles inside, Escape closes and focus returns to the opener. */
export function Dialog({ label, className, onClose, onKeyDown, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) {
      opener.current = document.activeElement;
      dialog.showModal();
      dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    }
    return () => {
      if (opener.current instanceof HTMLElement) opener.current.focus();
    };
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    // The game listens on window; keys typed into a dialog are not driving input.
    event.stopPropagation();
    onKeyDown?.(event);
    if (event.key !== "Tab") return;
    const stops = tabStops(event.currentTarget);
    const edge = event.shiftKey ? stops[0] : stops.at(-1);
    const active = document.activeElement;
    if (active === edge || active === event.currentTarget || active === document.body) {
      event.preventDefault();
      (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
    }
  };

  return (
    <dialog
      ref={ref}
      className={className}
      aria-label={label}
      onKeyDown={handleKeyDown}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
      // Chrome skips `cancel` on a repeated Escape and closes directly.
      onClose={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {children}
    </dialog>
  );
}
