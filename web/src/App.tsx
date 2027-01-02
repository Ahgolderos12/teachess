import { type MouseEvent, useEffect, useState } from "react";
import { Navigate, NavLink, Route, Routes, useLocation, useParams } from "react-router-dom";

import { useAuth } from "./auth";
import { Alert } from "./components/common";
import { useLessonNews } from "./components/Lesson";
import { PasteProvider, WaitingNotice } from "./components/PasteGame";
import { NavIcon } from "./components/NavIcon";
import { SyncIndicator } from "./components/SyncIndicator";
import { CrownIcon } from "./components/TeacherIcon";
import { TeacherDock } from "./components/TeacherPanel";
import { UpdateNotice } from "./components/UpdateNotice";
import { openInstall, tellGames, useInstall } from "./install";
import { IN_BROWSER } from "./local/client";
import { AccountPage } from "./pages/AccountPage";
import { BoardPage } from "./pages/BoardPage";
import { GamePage } from "./pages/GamePage";
import { GamesPage } from "./pages/GamesPage";
import { HomePage } from "./pages/HomePage";
import { ImportPage } from "./pages/ImportPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { OpeningsPage } from "./pages/OpeningsPage";
import { PracticePage } from "./pages/PracticePage";
import { SettingsPage } from "./pages/SettingsPage";
import { StatsPage } from "./pages/StatsPage";
import { TeacherPage } from "./pages/TeacherPage";
import { TodayPage } from "./pages/TodayPage";
import { usePreload } from "./sections";
import { useStatus } from "./status";
import { NARROW, useTeacher } from "./teacher";

const RAIL_KEY = "teachess.rail.collapsed";

export function App() {
  usePreload();
  const { status, error } = useStatus();
  const { user: account } = useAuth().session;
  const { panelOpen, open, close } = useTeacher();
  const { pathname } = useLocation();
  const canInstall = useInstall().way !== null;
  const news = useLessonNews();
  useEffect(() => {
    if (status) tellGames(status.users.length > 0);
  }, [status]);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const toggleRail = () => {
    setCollapsed(!collapsed);
    try {
      localStorage.setItem(RAIL_KEY, collapsed ? "0" : "1");
    } catch {
      // Private windows may refuse storage: the choice lasts until the page is closed.
    }
  };
  // Without its text a link needs the browser's own label under the pointer.
  const hint = (label: string) => (collapsed ? label : undefined);

  /** On a phone the tab is the Teacher's button: it opens the sheet over any screen. */
  const onTeacherTab = (event: MouseEvent) => {
    if (!window.matchMedia(NARROW).matches || pathname === "/teacher") return;
    event.preventDefault();
    if (panelOpen) close();
    else open();
  };
  return (
    <PasteProvider>
    <div className={`app ${panelOpen ? "teacher-open" : ""} ${collapsed ? "rail-collapsed" : ""} ${/^\/games\/\d+$/.test(pathname) ? "on-game" : ""} ${pathname === "/board" ? "on-board" : ""}`}>
      <header className="sidebar">
        <NavLink to="/" className="brand">
          <CrownIcon />
          <span className="nav-text">
            Teach<b>ess</b>
          </span>
        </NavLink>
        <nav className="nav" aria-label="Principal">
          <NavLink
            to="/"
            className={() => (["/", "/today"].includes(pathname) ? "active" : "")}
            title={hint("Inicio")}
          >
            <NavIcon name="home" />
            <span className="nav-text">Inicio</span>
          </NavLink>
          <NavLink to="/games" title={hint("Partidas")}>
            <NavIcon name="games" />
            <span className="nav-text">Partidas</span>
          </NavLink>
          <NavLink to="/board" title={hint("Tablero")}>
            <NavIcon name="board" />
            <span className="nav-text">Tablero</span>
          </NavLink>
          <NavLink to="/openings" title={hint("Aperturas")}>
            <NavIcon name="openings" />
            <span className="nav-text">Aperturas</span>
          </NavLink>
          <NavLink to="/stats" title={hint("Progreso")}>
            <NavIcon name="progress" />
            <span className="nav-text">Progreso</span>
          </NavLink>
          <NavLink
            to="/teacher"
            className={({ isActive }) => (isActive ? "nav-teacher active" : "nav-teacher")}
            onClick={onTeacherTab}
            title={hint("Teacher")}
          >
            <CrownIcon />
            <span className="nav-text">Teacher</span>
            {news && <span className="teacher-dot" role="status" aria-label="Tiene algo que contarte" />}
          </NavLink>
          {account && (
            <NavLink to="/account" title={hint("Cuenta")}>
              <NavIcon name="account" />
              <span className="nav-text">Cuenta</span>
            </NavLink>
          )}
        </nav>
        <button
          type="button"
          className="rail-toggle"
          onClick={toggleRail}
          aria-expanded={!collapsed}
          title={hint("Mostrar el menú")}
        >
          <NavIcon name={collapsed ? "expand" : "collapse"} />
          <span className="nav-text">Minimizar menú</span>
        </button>
        <SyncIndicator />
        <NavLink to="/settings" className="settings-link" aria-label="Ajustes" title={hint("Ajustes")}>
          <NavIcon name="settings" />
          <span className="nav-text">Ajustes</span>
        </NavLink>
      </header>
      <div className="content">
        <main className="main">
          {error && (
            <Alert kind="error">
              No se pudo conectar con Teachess: {error}. Si has cerrado su ventana, vuelve a
              abrirlo.
            </Alert>
          )}
          <WaitingNotice />
          {status?.updates && <UpdateNotice />}
          {status && !status.stockfish && (
            <Alert kind="warning">
              Stockfish no está configurado: puedes importar y ver partidas, pero no analizarlas.
              Indica la ruta del binario en <code>STOCKFISH_PATH</code> (archivo <code>.env</code>)
              y reinicia Teachess.
            </Alert>
          )}
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/today" element={<TodayPage />} />
            <Route path="/games" element={<GamesPage />} />
            <Route path="/board" element={<BoardPage />} />
            <Route path="/openings" element={<OpeningsPage />} />
            <Route path="/import" element={<ImportPage />} />
            <Route path="/games/:id" element={<GamePage />} />
            <Route path="/games/:id/practice" element={<PracticePage />} />
            <Route path="/teacher" element={<TeacherPage />} />
            <Route path="/stats" element={<StatsPage />} />
            <Route path="/stats/:user" element={<StatsPage />} />
            <Route path="/report" element={<Navigate to="/stats" replace />} />
            <Route path="/report/:user" element={<ReportRedirect />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/account" element={<AccountPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </main>
        <footer className="footer muted small">
          Teachess {status?.version ?? ""} · El motor calcula, el Teacher explica · {" "}
          {account ? "Las demás cuentas no ven tus partidas." : "Tus datos se quedan en este equipo."}
          {IN_BROWSER && (
            <>
              {" · "}
              <a href="https://github.com/ahgolderos12/teachess">Código y licencia (GPL)</a>
            </>
          )}
          {canInstall && (
            <>
              {" · "}
              <button type="button" className="link-button" onClick={openInstall}>
                Instalar en el móvil
              </button>
            </>
          )}
        </footer>
      </div>
      <TeacherDock news={news} />
    </div>
    </PasteProvider>
  );
}

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(RAIL_KEY) === "1";
  } catch {
    return false;
  }
}

/** Old /report links now open the Statistics page. */
function ReportRedirect() {
  const { user = "" } = useParams();
  return <Navigate to={`/stats/${encodeURIComponent(user)}`} replace />;
}
