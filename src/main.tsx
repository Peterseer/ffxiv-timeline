import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { importDesktopDrafts } from "./lib/storage";
import "./styles.css";

async function mount() {
  let migrationFailed = false;
  try { await importDesktopDrafts(); }
  catch { migrationFailed = true; }
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App migrationFailed={migrationFailed} />
    </StrictMode>,
  );
}
void mount();
