import { Chess } from "chess.js";
import { type FormEvent, Fragment, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

import { api } from "../api";
import { colorToMove, TOOL_LABELS, uciSquares } from "../format";
import { IN_BROWSER } from "../local/client";
import { leaveToSignIn } from "../local/signIn";
import { BEST_ARROW } from "../marks";
import { type ChatTurn, useTeacherChat } from "../teacherChat";
import type { TeacherBoard } from "../types";
import { Board } from "./Board";
import { Alert } from "./common";
import { Moves } from "./Moves";

/** What has been said so far. It keeps the end in view while the Teacher writes. */
export function TeacherMessages() {
  const { turns, busy } = useTeacherChat();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (turns.length > 0) end.current?.scrollIntoView({ block: "nearest" });
  }, [turns]);
  if (turns.length === 0) return null;
  return (
    <div className="teacher-talk-list" aria-live="polite" aria-busy={busy}>
      {turns.map((turn, i) => (
        <Turn key={i} id={i} turn={turn} last={i === turns.length - 1} />
      ))}
      <div ref={end} />
    </div>
  );
}

function Turn({ id, turn, last }: { id: number; turn: ChatTurn; last: boolean }) {
  const lastBoard = turn.parts.map((p) => p.kind).lastIndexOf("board");
  return (
    <div>
      <p className="teacher-asked">
        <Moves text={turn.asked} />
      </p>
      {turn.parts.map((part, i) =>
        part.kind === "board" ? (
          <ChatBoard
            key={i}
            id={`chat-${id}-${i}`}
            board={part.board}
            canAnswer={last && turn.done && !turn.error && i === lastBoard}
          />
        ) : (
          part.text.trim() && (
            <div key={i} className="teacher-says teacher-text">
              <Written text={part.text} />
            </div>
          )
        ),
      )}
      {!turn.done && (turn.tool || turn.parts.length === 0) && (
        <p className="teacher-thinking">
          {turn.tool ? `Mirando ${TOOL_LABELS[turn.tool] ?? "tus partidas"}…` : "Pensando…"}
        </p>
      )}
      {turn.error && <Alert kind="error">{turn.error}</Alert>}
    </div>
  );
}

/** The Teacher writes plain text with a few **bold** words. */
function Written({ text }: { text: string }) {
  return (
    <p>
      {text
        .trimEnd()
        .split(/\*\*(.+?)\*\*/g)
        .map((part, i) =>
          i % 2 ? (
            <strong key={i}>
              <Moves text={part} />
            </strong>
          ) : (
            <Fragment key={i}>
              <Moves text={part} />
            </Fragment>
          ),
        )}
    </p>
  );
}

/** A position inside the conversation; the player can answer by moving a piece on the last one. */
function ChatBoard({ id, board, canAnswer }: { id: string; board: TeacherBoard; canAnswer: boolean }) {
  const { send, busy } = useTeacherChat();
  const [played, setPlayed] = useState<string | null>(null); // position after the answer
  const active = canAnswer && !busy && !played;
  const arrow = uciSquares(board.arrow?.uci);

  const answer = (from: string, to: string): boolean => {
    const chess = new Chess(board.fen);
    try {
      const { san } = chess.move({ from, to, promotion: "q" });
      setPlayed(chess.fen());
      send(`Mi jugada en el tablero: ${san} (posición: ${board.fen})`, {
        shown: `Yo jugaría ${san}`,
      });
      return true;
    } catch {
      return false; // illegal: the piece goes back
    }
  };

  return (
    <div className="chat-board">
      <Board
        options={{
          id,
          position: played ?? board.fen,
          boardOrientation: board.orientation,
          arrows:
            arrow && !played
              ? [{ startSquare: arrow[0], endSquare: arrow[1], color: BEST_ARROW }]
              : [],
          animationDurationInMs: 200,
        }}
        onMove={active ? answer : undefined}
      />
      <p className="small muted">
        {board.caption && <Moves text={board.caption} color={colorToMove(board.fen)} />}
        {active && `${board.caption ? " · " : ""}Puedes responder moviendo una pieza.`}
      </p>
    </div>
  );
}

/** The free AI: each player signs in to an account of their own, once. */
function ConnectAI() {
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const connect = () => {
    setLeaving(true);
    setError(null);
    const leave = IN_BROWSER
      ? leaveToSignIn()
      : api.connectTeacher().then(({ url }) => window.location.assign(url));
    leave.catch((err: unknown) => {
      setLeaving(false);
      setError(err instanceof Error ? err.message : String(err));
    });
  };
  return (
    <div className="teacher-connect">
      <p>
        <strong>Escríbeme con tus palabras, gratis.</strong> Conecta la IA una vez: creas una cuenta
        gratuita en OpenRouter, aceptas y vuelves aquí.
      </p>
      <p className="muted small">
        Lo que escribas y los datos de las partidas de las que hablemos se envían a OpenRouter y a
        la empresa de cada IA, que puede usarlos para entrenarla. No escribas nada privado. Hay un
        máximo de preguntas al día.
        {IN_BROWSER && " La conexión se guarda solo en este navegador."}
      </p>
      <p className="muted small">
        Estas IA se equivocan a menudo al explicar una jugada. Las jugadas y las evaluaciones del
        tablero son de Stockfish: si no coinciden, fíate del tablero.
      </p>
      <button type="button" className="button" onClick={connect} disabled={leaving}>
        {leaving ? "Abriendo OpenRouter…" : "Conectar la IA"}
      </button>
      {error && <Alert kind="error">{error}</Alert>}
    </div>
  );
}

/** Where the player writes; without an AI it says what is missing. */
export function TeacherForm({
  placeholder = "Pregúntame lo que quieras…",
  compact = false,
}: {
  placeholder?: string;
  compact?: boolean; // in the panel: connecting the AI is explained on the Teacher page
}) {
  const { available, enabled, ai, busy, turns, send, restart } = useTeacherChat();
  const [text, setText] = useState("");
  if (!enabled || available === null) return null;
  if (!available && ai === "openrouter") {
    return compact ? (
      <p className="small">
        ¿Quieres escribirme con tus palabras? <Link to="/teacher">Conecta la IA gratuita</Link>.
      </p>
    ) : (
      <ConnectAI />
    );
  }
  if (!available) {
    return (
      <p className="muted small">
        Para escribirme con tus palabras hace falta Claude Code, instalado en este equipo y con tu
        cuenta de Claude.
      </p>
    );
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const message = text.trim();
    if (!message || busy) return;
    setText("");
    send(message);
  };
  return (
    <form className="chat-form teacher-form" onSubmit={submit}>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
        placeholder={placeholder}
        rows={2}
        maxLength={2000}
        aria-label="Escríbele al Teacher"
      />
      <button type="submit" className="button" disabled={busy || !text.trim()}>
        Enviar
      </button>
      {compact && ai === "openrouter" && turns.length > 0 && (
        <p className="muted small">IA gratuita: puede equivocarse. Fíate del tablero.</p>
      )}
      {turns.length > 0 && (
        <button type="button" className="link-button" onClick={restart}>
          Empezar otra conversación
        </button>
      )}
    </form>
  );
}
