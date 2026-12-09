import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ErrorBoundary } from "./ErrorBoundary";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {/* Last line of defence: an unexpected error shows a message with a retry, never a blank page. */}
    <ErrorBoundary
      name="the app"
      fallback={(reset) => (
        <div className="loading app-error" role="alert">
          <p>Sorry, UrbanLens hit a problem.</p>
          <button className="blueprint-btn" onClick={reset}>
            Try again
          </button>
        </div>
      )}
    >
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
