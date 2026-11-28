import { createRoot } from "react-dom/client";
import { App } from "./App";
import { registerServiceWorker, trackViewport } from "./lib/hooks";
import "./styles.css";

trackViewport();
registerServiceWorker();
createRoot(document.getElementById("root")!).render(<App />);
