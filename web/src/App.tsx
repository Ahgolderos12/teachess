import type { MouseEvent } from "react";
import { Navigate, NavLink, Route, Routes, useLocation, useParams } from "react-router-dom";

import { useAuth } from "./auth";
import { Alert } from "./components/common";
import { SyncIndicator } from "./components/SyncIndicator";
import { CrownIcon, TeacherIcon } from "./components/TeacherIcon";
import { TeacherDock } from "./components/TeacherPanel";
import { UpdateNotice } from "./components/UpdateNotice";
import { AccountPage } from "./pages/AccountPage";
import { GamePage } from "./pages/GamePage";
import { GamesPage } from "./pages/GamesPage";
import { ImportPage } from "./pages/ImportPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { PracticePage } from "./pages/PracticePage";
import { StatsPage } from "./pages/StatsPage";
import { TeacherPage } from "./pages/TeacherPage";
import { TodayPage } from "./pages/TodayPage";
import { useStatus } from "./status";
import { NARROW, useTeacher } from "./teacher";

export function App() {
  const { status, error } = useStatus();
  const { user: account } = useAuth().session;
  const { panelOpen, open, close } = useTeacher();
  const { pathname } = useLocation();

  /** On a phone the tab is the Teacher's button: it opens the sheet over any screen. */
  const onTeacherTab = (event: MouseEvent) => {
    if (!window.matchMedia(NARROW).matches || pathname === "/teacher") return;
    event.preventDefault();
    if (panelOpen) close();
    else open();
  };
  return (
    <div className={`app ${panelOpen ? "teacher-open" : ""} ${/^\/games\/\d+$/.test(pathname) ? "on-game" : ""}`}>
      <header className="sidebar">
        <NavLink to="/" className="brand">
          <TeacherIcon />
          <span>
            Teach<b>ess</b>
          </span>
        </NavLink>
        <nav className="nav" aria-label="Principal">
          <NavLink to="/" end>
            Hoy
          </NavLink>
          <NavLink to="/games">Partidas</NavLink>
          <NavLink to="/stats">Progreso</NavLink>
          <NavLink
            to="/teacher"
            className={({ isActive }) => (isActive ? "nav-teacher active" : "nav-teacher")}
            onClick={onTeacherTab}
          >
            <CrownIcon />
            Teacher
          </NavLink>
          {account && <NavLink to="/account">Cuenta</NavLink>}
        </nav>
        <SyncIndicator />
      </header>
      <div className="content">
        <main className="main">
          {error && (
            <Alert kind="error">
              No se pudo conectar con Teachess: {error}. Si has cerrado su ventana, vuelve a
              abrirlo.
            </Alert>
          )}
          {status?.updates && <UpdateNotice />}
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
            <Route path="/teacher" element={<TeacherPage />} />
            <Route path="/stats" element={<StatsPage />} />
            <Route path="/stats/:user" element={<StatsPage />} />
            <Route path="/report" element={<Navigate to="/stats" replace />} />
            <Route path="/report/:user" element={<ReportRedirect />} />
            <Route path="/account" element={<AccountPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </main>
        <footer className="footer muted small">
          Teachess {status?.version ?? ""} · El motor calcula, el Teacher explica · {" "}
          {account ? "Las demás cuentas no ven tus partidas." : "Tus datos se quedan en este equipo."}
        </footer>
      </div>
      <TeacherDock />
    </div>
  );
}

/** Old /report links now open the Statistics page. */
function ReportRedirect() {
  const { user = "" } = useParams();
  return <Navigate to={`/stats/${encodeURIComponent(user)}`} replace />;
}
