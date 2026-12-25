import { useEffect, useRef } from "react";
import { inMenu, type PadButton, pads, withoutDeadZone } from "~/entities/input";
import { useGame } from "@arraona/shared";
import { onFrame } from "../common/frame";

/*
 * Moves the page's own focus with the pad: every screen is made of ordinary buttons, radios and inputs, and works
 * without knowing about this.
 */

export { usePad } from "~/entities/input";
export type { PadButton } from "~/entities/input";

type Direction = "up" | "down" | "left" | "right";

const FOCUSABLE = "button:not(:disabled), a[href], input:not(:disabled), [tabindex='0']";
/** Milliseconds a direction is held before it repeats, and between repeats. */
const REPEAT_AFTER = 380;
const REPEAT_EVERY = 105;
/** Repeats after which a slider goes faster, and how much. */
const FAST_AFTER = 8;
const FAST = 3;
/** The left stick chooses a direction past the first value and lets go of it below the second. */
const STICK_ON = 0.55;
const STICK_OFF = 0.35;
/** Boxes that overlap by less than this are one after the other, pixels. */
const SLACK = 4;
/** Something further away than this share of the visible part is scrolled towards before it gets the focus. */
const FAR = 0.25;
const SCROLL_STEP = 0.35;
/** Pixels per second with the right stick. */
const SCROLL_SPEED = 1300;
/** Pixels per second across the map, and how fast it zooms: e to this power in a second. */
const MAP_SPEED = 950;
const MAP_ZOOM = 1.9;

// ---------- listening ----------

type Listener = (button: PadButton) => boolean | void;

/** Opens the keyboard on the screen for a text box. */
let writeIn: (input: HTMLInputElement) => void = () => undefined;
export function onWrite(listener: typeof writeIn) {
  writeIn = listener;
}

/** Puts the focus on a text box, ready to write in it with the pad. */
export function writeWithPad(input: HTMLInputElement) {
  input.focus();
  writeIn(input);
}

/** While set, its owner hears of presses first and the sticks no longer move the focus. */
let captor: Listener | null = null;

/** Calls `listener` for every press while mounted, before the rest; true keeps the press. */
export function usePadPress(listener: Listener) {
  const latest = useRef(listener);
  latest.current = listener;
  useEffect(() => pads.onPress((button) => latest.current(button)), []);
}

/** Takes the sticks, and the presses it returns true for, while `active`: for screens not made of things to focus. */
export function usePadCapture(active: boolean, listener: Listener) {
  const latest = useRef(listener);
  latest.current = listener;
  useEffect(() => {
    if (!active) return;
    const own: Listener = (button) => latest.current(button);
    captor = own;
    return () => {
      if (captor === own) captor = null;
    };
  }, [active]);
}

interface PadMap {
  /** Pixels to move the view by, right and down, and how many times closer to look. */
  move: (right: number, down: number, zoom: number) => void;
  pick: () => void;
  centre: () => void;
  search: () => void;
}

/** Left stick or cross pad to move, triggers or right stick for the zoom. */
export function usePadMap(active: boolean, map: PadMap) {
  const latest = useRef(map);
  latest.current = map;
  usePadCapture(active, (button) => {
    if (button === "cross") map.pick();
    else if (button === "triangle") map.centre();
    else if (button === "square") {
      map.search();
      const box = document.activeElement;
      if (box instanceof HTMLInputElement) writeIn(box);
    } else return false;
    return true;
  });
  useEffect(() => {
    if (!active) return;
    let before = performance.now();
    // Whoever opens the map while driving still holds stick and trigger: each counts once it has been let go.
    const released = new Set<string>();
    const fresh = (name: string, value: number) => {
      if (Math.abs(value) < 0.05) released.add(name);
      return released.has(name) ? value : 0;
    };
    return onFrame((now) => {
      const elapsed = Math.min(0.1, (now - before) / 1000);
      before = now;
      if (!pads.sample()) return;
      const { reading } = pads;
      const { x, y } = withoutDeadZone(reading.leftX, reading.leftY);
      const size = fresh("left stick", Math.hypot(x, y));
      const right = x * size + Number(pads.isDown("right")) - Number(pads.isDown("left"));
      const down = y * size + Number(pads.isDown("down")) - Number(pads.isDown("up"));
      const closer =
        fresh("r2", pads.value("r2")) -
        fresh("l2", pads.value("l2")) -
        fresh("right stick", withoutDeadZone(reading.rightX, reading.rightY).y);
      if (right === 0 && down === 0 && Math.abs(closer) < 0.05) return;
      const pan = MAP_SPEED * elapsed;
      latest.current.move(right * pan, down * pan, Math.exp(closer * MAP_ZOOM * elapsed));
    });
  }, [active]);
}

// ---------- moving the focus ----------

/** The dialog on top, or the page. */
function screen(): HTMLElement {
  const dialogs = document.querySelectorAll<HTMLElement>("dialog[open]");
  return dialogs[dialogs.length - 1] ?? document.body;
}

const isRadio = (element: Element): element is HTMLInputElement =>
  element instanceof HTMLInputElement && element.type === "radio";
const isRange = (element: Element): element is HTMLInputElement =>
  element instanceof HTMLInputElement && element.type === "range";

/** The nearest box around `element`, itself included, that has more to show than fits. */
function scrollerOf(element: Element | null): HTMLElement | null {
  for (let at = element; at instanceof HTMLElement; at = at.parentElement)
    if (at.scrollHeight > at.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
  return null;
}

const canScroll = (box: HTMLElement, sign: 1 | -1) =>
  sign > 0 ? box.scrollTop + box.clientHeight < box.scrollHeight - 1 : box.scrollTop > 1;

function scroll(box: HTMLElement, sign: 1 | -1) {
  box.scrollBy({ top: sign * box.clientHeight * SCROLL_STEP, behavior: "smooth" });
}

/** One of several to choose from before pressing the form's own button, as in the trials. */
const hasSubmit = ({ form }: HTMLInputElement) => form?.querySelector("[type='submit']") != null;

function focus(element: HTMLElement) {
  element.focus({ preventScroll: true });
  element.scrollIntoView({ block: "nearest", inline: "nearest" });
  // Nothing happens until the form is sent, so what has the focus may as well be shown.
  if (isRadio(element) && !element.checked && hasSubmit(element)) element.click();
}

const centre = ({ left, right }: DOMRect) => (left + right) / 2;

/** Coming from outside a group of radios lands on the chosen one, as with the Tab key. */
function landing(target: HTMLElement, from: HTMLElement, all: HTMLElement[]): HTMLElement {
  if (!isRadio(target) || (isRadio(from) && from.name === target.name)) return target;
  return all.find((other) => isRadio(other) && other.name === target.name && other.checked) ?? target;
}

/** The next row in reading order, and in it whatever lies straightest above or below. */
function vertical(all: HTMLElement[], from: HTMLElement, sign: 1 | -1): HTMLElement | undefined {
  const at = all.indexOf(from);
  const rest = sign > 0 ? all.slice(at + 1) : all.slice(0, at).reverse();
  const box = from.getBoundingClientRect();
  const boxes = new Map(rest.map((element) => [element, element.getBoundingClientRect()]));
  const first = rest.find((element) => {
    const { top, bottom } = boxes.get(element)!;
    return sign > 0 ? top >= box.bottom - SLACK : bottom <= box.top + SLACK;
  });
  if (!first) return undefined;
  const row = boxes.get(first)!;
  const middle = centre(box);
  return rest
    .filter((element) => {
      const { top, bottom } = boxes.get(element)!;
      return top < row.bottom - SLACK && bottom > row.top + SLACK;
    })
    .reduce((best, element) =>
      Math.abs(centre(boxes.get(element)!) - middle) < Math.abs(centre(boxes.get(best)!) - middle) ? element : best,
    );
}

/** The nearest to that side, preferably in the same form and at the same height. */
function horizontal(all: HTMLElement[], from: HTMLElement, sign: 1 | -1): HTMLElement | undefined {
  const box = from.getBoundingClientRect();
  const form = from.closest("form");
  let best: HTMLElement | undefined;
  let least = Infinity;
  for (const element of all) {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    const across = sign > 0 ? left - box.right : box.left - right;
    if (element === from || across < -SLACK) continue;
    const beside = Math.max(0, top - box.bottom, box.top - bottom);
    const distance = across + 1000 * beside + (element.closest("form") === form ? 0 : 1e7);
    if (distance >= least) continue;
    least = distance;
    best = element;
  }
  return best;
}

function slide(range: HTMLInputElement, sign: 1 | -1, repeats: number) {
  const steps = repeats > FAST_AFTER ? FAST : 1;
  if (sign > 0) range.stepUp(steps);
  else range.stepDown(steps);
  range.dispatchEvent(new Event("input", { bubbles: true }));
}

const sendKey = (element: Element, key: string) =>
  element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

/** A box with its suggestions open moves among them by itself. */
const isChoosing = (element: Element) =>
  element.getAttribute("aria-expanded") === "true" && element.role === "combobox";

function move(direction: Direction, repeats: number) {
  const within = screen();
  const all = [...within.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((element) =>
    element.checkVisibility({ visibilityProperty: true }),
  );
  const from = document.activeElement;
  if (!(from instanceof HTMLElement) || !all.includes(from)) {
    const start = within.querySelector<HTMLElement>("[data-autofocus]") ?? all[0];
    if (start) focus(start);
    return;
  }
  const sign = direction === "down" || direction === "right" ? 1 : -1;
  if (direction === "left" || direction === "right") {
    if (isRange(from)) return slide(from, sign, repeats);
    const target = horizontal(all, from, sign);
    if (target) focus(landing(target, from, all));
    return;
  }

  if (isChoosing(from)) return void sendKey(from, sign > 0 ? "ArrowDown" : "ArrowUp");
  const box = scrollerOf(from);
  let target: HTMLElement | undefined;
  if (box === from) {
    // A text with the focus on itself: on to what it contains, if anything.
    const inside = all.filter((element) => element !== from && from.contains(element));
    const { top } = from.getBoundingClientRect();
    target = sign > 0 ? inside.find((element) => element.getBoundingClientRect().top >= top) : undefined;
  } else target = vertical(all, from, sign);
  if (target) target = landing(target, from, all);

  if (box && canScroll(box, sign)) {
    if (!target || !box.contains(target)) return scroll(box, sign);
    const seen = box.getBoundingClientRect();
    const at = target.getBoundingClientRect();
    if ((sign > 0 ? at.top - seen.bottom : seen.top - at.bottom) > seen.height * FAR) return scroll(box, sign);
  }
  // Holding the button stops at the end; pressing it again goes round.
  if (!target && box === from && sign < 0) target = vertical(all, from, sign);
  if (!target && repeats === 0) target = sign > 0 ? all[0] : all.at(-1);
  if (target) focus(landing(target, from, all));
}

// ---------- buttons ----------

function accept() {
  const at = document.activeElement;
  if (!(at instanceof HTMLElement) || !screen().contains(at)) return move("down", 0);
  if (isChoosing(at)) return void sendKey(at, "Enter");
  if (at instanceof HTMLInputElement && at.type === "text") return writeIn(at);
  if (isRadio(at) && at.checked && hasSubmit(at)) return at.form!.requestSubmit();
  at.click();
}

/** What Escape does. */
function goBack() {
  const top = screen();
  if (top !== document.body) top.dispatchEvent(new Event("cancel", { cancelable: true }));
}

/** Marked with `data-tabs`: a group of radios. */
function changeTab(sign: 1 | -1) {
  const tabs = [...screen().querySelectorAll<HTMLInputElement>("[data-tabs] input")];
  if (tabs.length === 0) return;
  const next = tabs[(tabs.findIndex(({ checked }) => checked) + sign + tabs.length) % tabs.length]!;
  next.click();
  focus(next);
}

function press(button: PadButton): boolean | void {
  if (!inMenu()) {
    if (button === "options") useGame.setState({ phase: "paused" });
    return;
  }
  if (captor?.(button)) return true;
  if (button === "cross") accept();
  else if (button === "circle") goBack();
  else if (button === "l1" || button === "r1") changeTab(button === "r1" ? 1 : -1);
  else if (button === "options") {
    if (useGame.getState().phase === "paused") useGame.setState({ phase: "playing", quickGarage: false });
    else goBack();
  }
}

// ---------- every frame ----------

let direction: Direction | null = null;
let repeats = 0;
let nextStep = 0;
let wasInMenu = false;
let last = 0;

function readDirection(): Direction | null {
  for (const way of ["up", "down", "left", "right"] as const) if (pads.isDown(way)) return way;
  const { leftX: x, leftY: y } = pads.reading;
  if (Math.max(Math.abs(x), Math.abs(y)) < (direction ? STICK_OFF : STICK_ON)) return null;
  const way = Math.abs(x) > Math.abs(y) ? (x > 0 ? "right" : "left") : y > 0 ? "down" : "up";
  return way;
}

function step(now: number) {
  const elapsed = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!pads.sample()) return;
  const menu = inMenu() && !captor;
  const before = direction;
  direction = readDirection();
  if (!menu) {
    wasInMenu = false;
    return;
  }
  // A stick already pushed when the menu opens has to come back first.
  if (!wasInMenu) nextStep = Infinity;
  wasInMenu = true;
  if (!direction) nextStep = 0;
  else if (direction !== before && nextStep !== Infinity) {
    repeats = 0;
    nextStep = now + REPEAT_AFTER;
    move(direction, 0);
  } else if (now >= nextStep) {
    nextStep = now + REPEAT_EVERY;
    move(direction, ++repeats);
  }

  const { y } = withoutDeadZone(pads.reading.rightX, pads.reading.rightY);
  if (y === 0) return;
  const top = screen();
  const box = scrollerOf(document.activeElement) ?? top.querySelector<HTMLElement>(".sheet-body");
  box?.scrollBy({ top: y * Math.abs(y) * SCROLL_SPEED * elapsed, behavior: "instant" });
}

/** Lets the pad move the focus while mounted. */
export function usePadFocus() {
  useEffect(() => {
    const stopListening = pads.onPress(press);
    const stopFrames = onFrame(step);
    return () => {
      stopListening();
      stopFrames();
    };
  }, []);
}
