import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import "./index.css"
import { ThemeProvider } from "./components/theme-provider"
import { SessionEntry } from "./session-entry"

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider defaultTheme="system" storageKey="swallowcare.theme">
      <SessionEntry />
    </ThemeProvider>
  </StrictMode>
)
