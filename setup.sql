import React from "react";
import ReactDOM from "react-dom/client";
import AuthGuard from "./AuthGuard.jsx";
import Dashboard from "./Dashboard.jsx";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <AuthGuard>
      <Dashboard />
    </AuthGuard>
  </React.StrictMode>
);
