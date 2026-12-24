export function opensChat(event: KeyboardEvent) {
  if (
    event.key !== "Enter" ||
    event.repeat ||
    event.defaultPrevented ||
    event.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return false;
  return !handlesEnter(event.target);
}

function handlesEnter(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.closest("input, textarea, select, button, [role=dialog]"))
  );
}
