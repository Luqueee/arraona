import { useEffect, useRef, useState } from "react";
import { answerSocial, inviteSocial, sendSocialChat, setSocialName, useSocial } from "../game/multiplayer/social";
import { enterSprint, useSprint } from "../game/multiplayer/sprint";
import { gridSize } from "../game/multiplayer/sprintProtocol";
import { closePublicProfile, loadPublicProfile, loadRanking, useRanking } from "../game/multiplayer/ranking";
import "./social.css";

export function Social() {
  const { connected, id, name, players, messages, invite, challenge, notice } = useSocial();
  const [open, setOpen] = useState(false);
  const board = useSprint((state) => state.board);
  const ranking = useRanking();
  useEffect(() => {
    if (open || board?.phase === "finished") loadRanking(useRanking.getState().board?.course ?? null);
  }, [open, board?.phase]);
  const entry = board?.rows.find((row) => row.id === id);
  const [editing, setEditing] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!connected) return;
    const onKeyDown = (event: KeyboardEvent) => {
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
        return;
      if (
        event.target instanceof HTMLElement &&
        (event.target.isContentEditable || event.target.closest("input, textarea, select, button, [role=dialog]"))
      )
        return;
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
  const mine = players.find((p) => p.id === id)?.name ?? name;
  return (
    <section
      className="social"
      aria-label="Multijugador"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          setEditing(false);
          setOpen(false);
          return;
        }
        e.stopPropagation();
      }}
    >
      <button
        className="social-toggle"
        type="button"
        onClick={() => {
          setOpen(!open);
          setEditing(false);
          follow.current = true;
        }}
        aria-expanded={open}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3V6a2 2 0 0 1 1-2ZM8 9h9M8 13h5" />
        </svg>
        Chat <span>{players.length} en línea</span>
        {open ? "×" : <kbd>Enter</kbd>}
      </button>
      {board && entry && (
        <div className="social-challenge sprint-board">
          <strong>{board.title}</strong>
          <div>
            {board.phase === "lobby"
              ? board.seconds
                ? `Parrilla en ${board.seconds} s`
                : "Esperando a otro piloto"
              : board.phase === "grid"
                ? "Preparando parrilla…"
                : board.phase === "countdown"
                  ? `Salida en ${board.seconds}`
                  : board.phase === "finished"
                    ? "Clasificación final"
                    : `En carrera · ${board.seconds} s restantes`}
          </div>
          {board.rows.map((row, i) => (
            <div key={row.id}>
              <b>
                {i + 1}. {row.id === id ? "Tú" : row.name}
              </b>
              <span>
                {row.retired
                  ? "Retirado"
                  : row.time !== null
                    ? `${(row.time / 1000).toFixed(3)} s`
                    : `${row.next}/${board.gates} controles`}
              </span>
            </div>
          ))}
        </div>
      )}
      {challenge && (
        <div className="social-challenge" role="status">
          <strong>Reto · 300 m en 2 min</strong>
          <div>
            Tú · {Math.floor(challenge.mine)} m{" "}
            <span>
              {challenge.opponent.name} · {Math.floor(challenge.theirs)} m
            </span>
          </div>
          <progress max={300} value={challenge.mine} aria-label="Tu distancia" />
        </div>
      )}
      {invite && (
        <div className="social-invite" role="status">
          <span>{invite.name} te reta a recorrer 300 m</span>
          <button onClick={() => answerSocial(invite.id, true)}>Aceptar</button>
          <button onClick={() => answerSocial(invite.id, false)}>Rechazar</button>
        </div>
      )}
      {notice && !challenge && (
        <p className="social-notice text-[12px]" role="status">
          {notice}
        </p>
      )}
      {open && (
        <div className="social-panel">
          {editing ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setSocialName(e.currentTarget.querySelector("input")!.value);
                setEditing(false);
              }}
            >
              <input
                id="social-name"
                name="alias"
                aria-label="Tu nombre"
                maxLength={24}
                defaultValue={mine}
                required
                autoFocus
              />
              <button>Guardar</button>
            </form>
          ) : (
            <header>
              <i>{mine.slice(0, 1)}</i>
              <strong>{mine}</strong>
              <button onClick={() => setEditing(true)}>Editar nombre</button>
            </header>
          )}
          {board && (
            <div className="sprint-control">
              <span>
                {board.title} · {board.rows.length}/{gridSize}
              </span>
              <button
                disabled={
                  !!challenge ||
                  board.phase === "finished" ||
                  entry?.retired ||
                  entry?.time != null ||
                  (!entry && (board.phase !== "lobby" || board.rows.length >= gridSize))
                }
                onClick={() => {
                  enterSprint(!entry);
                  setOpen(false);
                }}
              >
                {entry ? "Salir de carrera" : board.phase === "lobby" ? "Unirme a carrera" : "En curso"}
              </button>
            </div>
          )}
          <h2>Pilotos conectados</h2>
          <ul className="social-players">
            {players.map((player) => (
              <li key={player.id}>
                <span>{player.id === id ? `${player.name} (tú)` : player.name}</span>
                <button onClick={() => loadPublicProfile("session", player.id)}>Perfil</button>
                {player.id !== id && (
                  <button
                    disabled={!!challenge || !!entry || board?.rows.some((row) => row.id === player.id)}
                    onClick={() => inviteSocial(player.id)}
                  >
                    Retar
                  </button>
                )}
              </li>
            ))}
          </ul>
          <h2>Clasificación pública</h2>
          {ranking.board?.courses.length ? (
            <>
              <label className="ranking-course flex items-center gap-2 mb-2">
                Circuito
                <select
                  className="min-w-0 flex-1 p-[5px] text-white bg-[#273644] border border-solid border-[#ffffff42] rounded-[6px]"
                  value={ranking.board.course ?? ""}
                  onChange={(event) => loadRanking(event.target.value)}
                >
                  {ranking.board.courses.map((course) => (
                    <option key={course} value={course}>
                      {course}
                    </option>
                  ))}
                </select>
              </label>
              <button onClick={() => loadRanking(ranking.board?.course ?? null)}>Actualizar clasificación</button>
              <ol className="ranking-list max-h-[150px] overflow-y-auto my-2 pl-6">
                {ranking.board.rows.map((row) => (
                  <li key={row.id}>
                    <button onClick={() => loadPublicProfile("player", row.id)}>{row.name}</button>
                    <span>
                      {(row.time / 1000).toFixed(3)} s · {row.wins} victorias
                    </span>
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <p>Aún no hay tiempos públicos.</p>
          )}
          {ranking.profileOpen && (
            <div className="ranking-profile">
              <h2>Perfil público</h2>
              {ranking.profile ? (
                <>
                  <strong>{ranking.profile.name}</strong>
                  <p>
                    {ranking.profile.races} carreras · {ranking.profile.finishes} finalizadas · {ranking.profile.wins}{" "}
                    victorias · {(ranking.profile.meters / 1000).toFixed(1)} km
                  </p>
                  <ul>
                    {ranking.profile.times.map(({ course, time }) => (
                      <li key={course}>
                        {course}: {(time / 1000).toFixed(3)} s
                      </li>
                    ))}
                  </ul>
                  {!ranking.profile.times.length && <p>Aún no tiene tiempos registrados.</p>}
                </>
              ) : (
                <p>Perfil no disponible.</p>
              )}
              <button onClick={closePublicProfile}>Cerrar perfil</button>
            </div>
          )}
          <h2>Chat de Sabadell</h2>
          <div
            ref={log}
            className="social-messages"
            role="log"
            aria-live="polite"
            onScroll={(e) => {
              const el = e.currentTarget;
              follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 16;
            }}
          >
            {!messages.length && <small>Saluda a los demás pilotos</small>}
            {messages.map((m, i) => (
              <p key={i} data-own={m.id === id}>
                <b>{m.id === id ? "Tú" : m.name}</b> {m.text}
              </p>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const input = e.currentTarget.querySelector("input")!;
              if (input.value.trim()) sendSocialChat(input.value);
              follow.current = true;
              setOpen(false);
            }}
          >
            <input
              ref={composer}
              autoFocus
              aria-label="Mensaje"
              maxLength={200}
              placeholder="Enter para enviar o cerrar"
              autoComplete="off"
            />
            <button aria-label="Enviar">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="m3 4 18 8-18 8 3-8Zm3 8h14" />
              </svg>
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
