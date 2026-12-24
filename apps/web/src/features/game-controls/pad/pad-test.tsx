import { useEffect, useRef, useState } from "react";
import { PAD_BUTTONS, pads } from "~/entities/input";
import { onFrame } from "../common/frame";
import { usePad, usePadCapture } from "./pad";
import { PadDrawing, STICK_TRAVEL, TRIGGER_HEIGHT } from "./pad-drawing";
import { PadGlyph } from "./pad-glyph";

/** Seconds a button is held for what it does on this page; a short press only lights it. */
const HOLD = 1;

const number = (value: number) => value.toFixed(2).replace("-", "−");

/** Every pad as the browser hands it over, before the game makes anything of it. */
function report(seen: ReadonlySet<string>): string {
  const lines = [...navigator.getGamepads()].flatMap((pad) =>
    pad
      ? [
          `id: ${pad.id}`,
          `mapping: ${pad.mapping || "ninguno"}; ejes: ${pad.axes.length}; botones: ${pad.buttons.length}; vibración: ${pad.vibrationActuator ? "sí" : "no"}`,
          `ejes ahora: ${pad.axes.map((axis) => axis.toFixed(3)).join(" ")}`,
          `botones ahora: ${pad.buttons.map(({ value }) => value.toFixed(2)).join(" ")}`,
        ]
      : [],
  );
  return [
    ...lines,
    `vistos: ${[...seen].join(" ")}`,
    `sonido permitido: ${navigator.userActivation?.hasBeenActive}`,
    navigator.userAgent,
  ].join("\n");
}

/** Shows live what arrives from the pad. While it is open the buttons do nothing else. */
export function PadTest({ onLeave }: { onLeave: () => void }) {
  const connected = usePad((state) => state.connected);
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const [raw, setRaw] = useState("");
  const [shaken, setShaken] = useState("");
  const [copied, setCopied] = useState(false);
  const leave = useRef(onLeave);
  leave.current = onLeave;

  usePadCapture(true, (button) => {
    setSeen((before) => (before.has(button) ? before : new Set([...before, button])));
    return true;
  });

  const shake = async () => {
    const { actuator } = pads;
    if (!actuator) return setShaken("El navegador no ofrece vibración para este mando.");
    setShaken("Vibrando…");
    try {
      // The heavy motor alone, then the light one.
      const strong = await actuator.playEffect("dual-rumble", {
        startDelay: 1,
        duration: 600,
        strongMagnitude: 1,
        weakMagnitude: 0,
      });
      const weak = await actuator.playEffect("dual-rumble", {
        startDelay: 300,
        duration: 600,
        strongMagnitude: 0,
        weakMagnitude: 1,
      });
      setShaken(`Enviada: el navegador responde ${strong} y ${weak}.`);
    } catch (cause) {
      setShaken(`Ha fallado: ${String(cause)}`);
    }
  };
  const shakeNow = useRef(shake);
  shakeNow.current = shake;

  useEffect(() => {
    if (!connected) return;
    const root = box.current!;
    const parts = PAD_BUTTONS.map((button) => root.querySelector(`[data-part="${button}"]`));
    const travels = (["l2", "r2"] as const).map((name) => root.querySelector(`[data-travel="${name}"]`)!);
    const sticks = (["l", "r"] as const).map((side) => root.querySelector<SVGGElement>(`[data-stick="${side}"]`)!);
    const values = root.querySelector("output")!;
    let last = performance.now();
    let leaving = 0;
    let shaking = 0;
    const used = new Set<string>();
    return onFrame((now) => {
      const elapsed = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!pads.sample()) return;
      const { reading } = pads;
      const { leftX, leftY, rightX, rightY } = reading;
      parts.forEach((part, i) => part?.toggleAttribute("data-on", reading.down[i]));
      travels.forEach((travel, i) => travel.setAttribute("height", String(reading.values[6 + i]! * TRIGGER_HEIGHT)));
      sticks[0]!.style.transform = `translate(${leftX * STICK_TRAVEL}px, ${leftY * STICK_TRAVEL}px)`;
      sticks[1]!.style.transform = `translate(${rightX * STICK_TRAVEL}px, ${rightY * STICK_TRAVEL}px)`;
      values.textContent = `L ${number(leftX)}, ${number(leftY)} · R ${number(rightX)}, ${number(rightY)} · L2 ${number(pads.value("l2"))} · R2 ${number(pads.value("r2"))}`;

      if (Math.hypot(leftX, leftY) > 0.9) used.add("stick izquierdo");
      if (Math.hypot(rightX, rightY) > 0.9) used.add("stick derecho");
      if (used.size > 0)
        setSeen((before) => ([...used].every((name) => before.has(name)) ? before : new Set([...before, ...used])));

      const heldBefore = shaking;
      shaking = pads.isDown("triangle") ? shaking + elapsed : 0;
      if (heldBefore < HOLD && shaking >= HOLD) void shakeNow.current();
      // On letting go, or the same press would go on to whatever has the focus next.
      if (pads.isDown("circle")) leaving += elapsed;
      else if (leaving >= HOLD) leave.current();
      else leaving = 0;
    });
  }, [connected]);

  // Apart from the drawing, slowly enough to be read.
  useEffect(() => {
    if (!connected) return;
    const show = () => setRaw(report(seen));
    show();
    const timer = setInterval(show, 500);
    return () => clearInterval(timer);
  }, [connected, seen]);

  if (!connected)
    return (
      <div role="status">
        <p>No veo ningún mando.</p>
        <p className="note">
          Conéctalo por USB o Bluetooth y pulsa cualquier botón: el navegador no lo enseña hasta entonces. Si sigue sin
          salir, cierra Chrome del todo y vuelve a abrirlo con el mando ya enchufado.
        </p>
      </div>
    );

  return (
    <div ref={box} className="pad-test grid gap-3">
      <p className="note">
        Mueve los sticks, aprieta los gatillos y pulsa cada botón: se enciende al momento. Mantén{" "}
        <PadGlyph pad="triangle" /> un segundo para probar la vibración y <PadGlyph pad="circle" /> para salir.
      </p>
      <PadDrawing />
      <output />
      <p role="status">
        {PAD_BUTTONS.filter((button) => !seen.has(button) && button !== "ps" && button !== "share").length === 0
          ? "Todos los botones responden."
          : "Faltan por pulsar los que ves aquí:"}
      </p>
      <p className="pad-buttons">
        {PAD_BUTTONS.filter((button) => !seen.has(button)).map((button) => (
          <PadGlyph key={button} pad={button} />
        ))}
      </p>
      <p>
        <button type="button" className="button" onClick={shake}>
          Probar vibración
        </button>{" "}
        <button
          type="button"
          className="button"
          onClick={() => void navigator.clipboard.writeText(report(seen)).then(() => setCopied(true))}
        >
          {copied ? "Copiado" : "Copiar la lectura"}
        </button>
      </p>
      {shaken && <p role="status">{shaken}</p>}
      <pre className="note pad-raw">{raw}</pre>
    </div>
  );
}
