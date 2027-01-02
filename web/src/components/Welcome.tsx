import { Link } from "react-router-dom";

import { useAuth } from "../auth";
import { useStatus } from "../status";
import { useSync } from "../sync";
import { Alert, Loading } from "./common";
import { PlayersForm } from "./PlayersForm";

/** What a new player sees first: whose games to bring. */
export function Welcome() {
  const { status, reload } = useStatus();
  const { sync, running, refresh } = useSync();
  const { user: account } = useAuth().session;
  const players = status?.default_users;
  const failure = !running && sync?.job?.status === "error" ? sync.job.error : null;
  return (
    <section className="narrow">
      <h1>Aprende de tus propias partidas</h1>
      <p>
        Escribe tu usuario y Teachess descarga tus partidas, las analiza y cada día te propone resolver
        uno de tus errores.
      </p>
      {running ? (
        <Loading label={sync?.job?.message || "Descargando tus partidas…"} />
      ) : (
        <>
          {failure && <Alert kind="error">{failure}</Alert>}
          {account ? (
            <Link to="/account" className="button">
              Poner mis usuarios
            </Link>
          ) : (
            <PlayersForm
              key={`${players?.chesscom}-${players?.lichess}`}
              players={players}
              button="Traer mis partidas"
              onSaved={() => {
                reload();
                refresh();
              }}
            />
          )}
          <p>
            <Link to="/import">Importar un archivo PGN</Link>
          </p>
        </>
      )}
    </section>
  );
}
