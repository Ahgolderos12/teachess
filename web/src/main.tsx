import { Fragment, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import { App } from "./App";
import { AuthProvider } from "./auth";
import { BrowserGate } from "./components/BrowserGate";
import { InstallNotice } from "./components/InstallNotice";
import { watchInstall } from "./install";
import { IN_BROWSER } from "./local/client";
import { SHARED } from "./local/shared";
import { SharedApp } from "./SharedApp";
import { StatusProvider } from "./status";
import { SyncProvider } from "./sync";
import { TeacherProvider } from "./teacher";
import { TeacherChatProvider } from "./teacherChat";
import { applyTheme } from "./theme";
import "@fontsource-variable/rethink-sans";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Falta el elemento #root");

applyTheme();
if (!SHARED) watchInstall(); // someone came to see one game

const Gate = IN_BROWSER ? BrowserGate : Fragment;

createRoot(root).render(
  <StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <Gate>
        <AuthProvider>
          <StatusProvider>
            <SyncProvider>
              <TeacherProvider>
                <TeacherChatProvider>
                  {SHARED ? <SharedApp /> : <App />}
                </TeacherChatProvider>
              </TeacherProvider>
            </SyncProvider>
          </StatusProvider>
        </AuthProvider>
      </Gate>
      <InstallNotice />
    </BrowserRouter>
  </StrictMode>,
);
