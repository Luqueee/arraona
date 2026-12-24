import { useEffect, useRef, useState } from "react";
import { answerSocial, inviteSocial, sendSocialChat, setSocialName, useSocial } from "../game/multiplayer/social";
import "./social.css";

export function Social() {
  const { connected, id, name, players, messages, invite, challenge, notice } = useSocial();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!connected) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || event.repeat || event.defaultPrevented || event.isComposing ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.target instanceof HTMLElement && (event.target.isContentEditable ||
        event.target.closest("input, textarea, select, button, [role=dialog]"))) return;
      event.preventDefault();
      follow.current = true;
      setOpen(true);
      composer.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [connected]);
  const follow = useRef(true);
  useEffect(() => {
    if (log.current && follow.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages, open]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => useSocial.setState({ notice: "" }), 4500);
    return () => clearTimeout(timer);
  }, [notice]);
  if (!connected) return null;
  const mine = players.find(p => p.id === id)?.name ?? name;
  return <section className="social" aria-label="Multijugador" onKeyDown={e => {
    if (e.key === "Escape") {
      setEditing(false);
      setOpen(false);
      return;
    }
    e.stopPropagation();
  }}>
    <button className="social-toggle" type="button" onClick={() => { setOpen(!open); setEditing(false); follow.current = true; }} aria-expanded={open}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3V6a2 2 0 0 1 1-2ZM8 9h9M8 13h5"/></svg>
      Chat <span>{players.length} en línea</span>{open ? "×" : <kbd>Enter</kbd>}
    </button>
    {challenge && <div className="social-challenge" role="status">
      <strong>Reto · 300 m en 2 min</strong>
      <div>Tú · {Math.floor(challenge.mine)} m <span>{challenge.opponent.name} · {Math.floor(challenge.theirs)} m</span></div>
      <progress max={300} value={challenge.mine} aria-label="Tu distancia" />
    </div>}
    {invite && <div className="social-invite" role="status">
      <span>{invite.name} te reta a recorrer 300 m</span>
      <button onClick={() => answerSocial(invite.id, true)}>Aceptar</button>
      <button onClick={() => answerSocial(invite.id, false)}>Rechazar</button>
    </div>}
    {notice && !challenge && <p className="social-notice" role="status">{notice}</p>}
    {open && <div className="social-panel">
      {editing ? <form onSubmit={e => {
        e.preventDefault();
        setSocialName(e.currentTarget.querySelector("input")!.value);
        setEditing(false);
      }}>
        <input id="social-name" name="alias" aria-label="Tu nombre" maxLength={24} defaultValue={mine} required autoFocus />
        <button>Guardar</button>
      </form> : <header><i>{mine.slice(0, 1)}</i><strong>{mine}</strong><button onClick={() => setEditing(true)}>Editar nombre</button></header>}
      <h2>Pilotos conectados</h2>
      <ul className="social-players">{players.filter(p => p.id !== id).map(player => <li key={player.id}>
        <span>{player.name}</span><button disabled={!!challenge} onClick={() => inviteSocial(player.id)}>Retar</button>
      </li>)}{players.length < 2 && <li>Solo estás tú</li>}</ul>
      <h2>Chat de Sabadell</h2>
      <div ref={log} className="social-messages" role="log" aria-live="polite" onScroll={e => {
        const el = e.currentTarget;
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 16;
      }}>
        {!messages.length && <small>Saluda a los demás pilotos</small>}
        {messages.map((m, i) => <p key={i} data-own={m.id === id}><b>{m.id === id ? "Tú" : m.name}</b> {m.text}</p>)}
      </div>
      <form onSubmit={e => {
        e.preventDefault(); const input = e.currentTarget.querySelector("input")!;
        if (input.value.trim()) sendSocialChat(input.value);
        follow.current = true;
        setOpen(false);
      }}>
        <input ref={composer} autoFocus aria-label="Mensaje" maxLength={200} placeholder="Enter para enviar o cerrar" autoComplete="off" />
        <button aria-label="Enviar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 4 18 8-18 8 3-8Zm3 8h14"/></svg></button>
      </form>
    </div>}
  </section>;
}
