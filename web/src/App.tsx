import { lazy, Suspense } from "react";
import { Navigate, NavLink, Route, Routes, useParams } from "react-router-dom";

import { Alert, Loading } from "./components/common";
import { SyncIndicator } from "./components/SyncIndicator";
import { GamePage } from "./pages/GamePage";
import { GamesPage } from "./pages/GamesPage";
import { ImportPage } from "./pages/ImportPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { PracticePage } from "./pages/PracticePage";
import { StatsPage } from "./pages/StatsPage";
import { TodayPage } from "./pages/TodayPage";
import { useStatus } from "./status";

// The terminal (xterm.js) is heavy: load the Teacher tab only when it is opened.
const TeacherPage = lazy(() =>
  import("./pages/TeacherPage").then((module) => ({ default: module.TeacherPage })),
);

export function App() {
  const { status, error } = useStatus();
  return (
    <div className="app">
      <header className="sidebar">
        <NavLink to="/" className="brand">
          Teachess
        </NavLink>
        <nav className="nav" aria-label="Principal">
          <NavLink to="/" end>
            Hoy
          </NavLink>
          <NavLink to="/games">Partidas</NavLink>
          <NavLink to="/stats">Progreso</NavLink>
          <NavLink to="/teacher">Profesor</NavLink>
        </nav>
        <SyncIndicator />
      </header>
      <div className="content">
        <main className="main">
          {error && (
            <Alert kind="error">
              No se pudo conectar con Teachess: {error}. Arranca el servidor con{" "}
              <code>uv run teachess serve</code>.
            </Alert>
          )}
          {status && !status.stockfish && (
            <Alert kind="warning">
              Stockfish no está configurado: puedes importar y ver partidas, pero no analizarlas.
              Indica la ruta del binario en <code>STOCKFISH_PATH</code> (archivo <code>.env</code>)
              y reinicia Teachess.
            </Alert>
          )}
          <Routes>
            <Route path="/" element={<TodayPage />} />
            <Route path="/games" element={<GamesPage />} />
            <Route path="/import" element={<ImportPage />} />
            <Route path="/games/:id" element={<GamePage />} />
            <Route path="/games/:id/practice" element={<PracticePage />} />
            <Route
              path="/teacher"
              element={
                <Suspense fallback={<Loading />}>
                  <TeacherPage />
                </Suspense>
              }
            />
            <Route path="/stats" element={<StatsPage />} />
            <Route path="/stats/:user" element={<StatsPage />} />
            <Route path="/report" element={<Navigate to="/stats" replace />} />
            <Route path="/report/:user" element={<ReportRedirect />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </main>
        <footer className="footer muted small">
          Teachess {status?.version ?? ""} · El motor calcula, el coach explica · Tus datos se
          quedan en este equipo.
        </footer>
      </div>
    </div>
  );
}

/** Old /report links now open the Statistics page. */
function ReportRedirect() {
  const { user = "" } = useParams();
  return <Navigate to={`/stats/${encodeURIComponent(user)}`} replace />;
}
