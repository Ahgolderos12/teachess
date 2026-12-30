import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import { App } from "./App";
import { AuthProvider } from "./auth";
import { StatusProvider } from "./status";
import { SyncProvider } from "./sync";
import { TeacherProvider } from "./teacher";
import { TeacherChatProvider } from "./teacherChat";
import "@fontsource-variable/rethink-sans";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Falta el elemento #root");

createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <StatusProvider>
          <SyncProvider>
            <TeacherProvider>
              <TeacherChatProvider>
                <App />
              </TeacherChatProvider>
            </TeacherProvider>
          </SyncProvider>
        </StatusProvider>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);
