import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/dsh/base.css";
import "./styles/dsh/corner-shape.css";
import "./styles/dsh/design-platform.css";
import "./styles/dsh/focus.css";
import "./styles/dsh/scrollbar.css";
import "./styles/app.css";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
