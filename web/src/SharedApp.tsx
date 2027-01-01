import { useEffect, useState } from "react";

import { api } from "./api";
import { Alert, Loading } from "./components/common";
import { CrownIcon } from "./components/TeacherIcon";
import { useAsync } from "./hooks";
import { Game } from "./pages/GamePage";

const HOME = import.meta.env.BASE_URL;

/** What someone sees when they open the link of a game: that game and nothing else. */
export function SharedApp() {
  const [data] = useState(() => window.location.hash.slice(1));
  // Another link pasted in the same tab only changes what goes after the #.
  useEffect(() => {
    const again = () => window.location.reload();
    window.addEventListener("hashchange", again);
    return () => window.removeEventListener("hashchange", again);
  }, []);
  const opened = useAsync(
    () => (data ? api.openShared(data).then(({ game_id }) => api.game(game_id)) : Promise.reject(new Error("Este enlace no lleva ninguna partida."))),
    [data],
  );
  const game = opened.data;
  return (
    <div className="shared-app on-game">
      <header className="shared-head">
        {/* Not a Link: the whole Teachess has to open, with the games of whoever is looking. */}
        <a href={HOME} className="brand">
          <CrownIcon />
          <span>
            Teach<b>ess</b>
          </span>
        </a>
        <a href={HOME} className="button shared-try">
          Analizar mis partidas
        </a>
      </header>
      <main className="main">
        {opened.error ? (
          <Alert kind="error">{opened.error}</Alert>
        ) : !game ? (
          <Loading label="Abriendo la partida…" />
        ) : (
          <>
            <p className="shared-note">
              Partida de <strong>{game.username}</strong> contra <strong>{game.opponent}</strong>, analizada con
              Stockfish. Cuando pone «tú», habla de {game.username}.
            </p>
            <Game id={game.id} />
          </>
        )}
      </main>
    </div>
  );
}
