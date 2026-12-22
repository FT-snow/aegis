import { useEffect, type ReactNode } from "react";
import { AppDataProvider, useAppData } from "./appdata";
import { RouterProvider, useRouter } from "./router";
import { Shell } from "./pages/Shell";
import { Landing } from "./pages/Landing";
import { Login } from "./pages/Login";
import { Overview } from "./pages/Overview";
import { WalletDetail, Wallets } from "./pages/Wallets";
import { AgentDetail, Agents } from "./pages/Agents";
import { Tasks } from "./pages/Tasks";
import { Transactions } from "./pages/Transactions";
import { Approvals } from "./pages/Approvals";
import { Security } from "./pages/Security";
import { Arena } from "./pages/Arena";
import { Settings } from "./pages/Settings";
import { Link } from "./router";
import { Alert } from "./ui";
import { startDemoMode } from "./demo";

function SessionLoading() {
  return (
    <main className="loading-page" role="status" aria-live="polite">
      <span className="loading-spinner" aria-hidden="true" />
      <span>Opening your workspace</span>
    </main>
  );
}

function NotFound() {
  return (
    <div className="page">
      <header className="page-header">
        <div><h1>Page not found</h1><p className="muted page-desc">There is no page at this address in your workspace.</p></div>
      </header>
      <Link to="/overview" className="button button-secondary">Return to overview</Link>
    </div>
  );
}

function ProtectedPage({ children }: { children: ReactNode }) {
  return <Shell>{children}</Shell>;
}

function Application() {
  const { authStatus, authError } = useAppData();
  const { path, navigate } = useRouter();

  useEffect(() => {
    if (path === "/demo") navigate("/overview", { replace: true });
    if (authStatus === "unauthenticated" && path !== "/" && path !== "/login") {
      navigate("/login", { replace: true });
    }
    if (authStatus === "authenticated" && path === "/login") {
      navigate("/overview", { replace: true });
    }
  }, [authStatus, path, navigate]);

  if (path === "/") return <Landing />;
  if (authStatus === "loading") return <SessionLoading />;
  if (authError && authStatus === "unauthenticated" && path !== "/") {
    return (
      <main className="auth-page">
        <section className="auth-card" role="alert">
          <Link to="/" className="landing-brand" aria-label="AEGIS home">AEGIS<span>.</span></Link>
          <h1>Could not reach the Aegis service</h1>
          <p className="muted">Sign-in is unavailable until it responds. The demo works without it.</p>
          <Alert>{authError}</Alert>
          <button className="button button-primary" type="button" onClick={() => window.location.reload()}>Try again</button>
          <a href="/demo" className="button button-secondary" onClick={() => startDemoMode()}>Try the demo</a>
        </section>
      </main>
    );
  }
  if (authStatus === "unauthenticated") return <Login />;
  if (path === "/login") return <SessionLoading />;

  let page: ReactNode;
  if (path === "/overview" || path === "/demo") page = <Overview />;
  else if (path === "/wallets") page = <Wallets />;
  else if (path.startsWith("/wallets/")) page = <WalletDetail walletId={decodeURIComponent(path.slice("/wallets/".length))} />;
  else if (path === "/agents") page = <Agents />;
  else if (path.startsWith("/agents/")) page = <AgentDetail agentId={decodeURIComponent(path.slice("/agents/".length))} />;
  else if (path === "/tasks") page = <Tasks />;
  else if (path === "/transactions") page = <Transactions />;
  else if (path === "/approvals") page = <Approvals />;
  else if (path === "/security") page = <Security />;
  else if (path === "/arena") page = <Arena />;
  else if (path === "/settings") page = <Settings />;
  else page = <NotFound />;

  return <ProtectedPage>{page}</ProtectedPage>;
}

export default function App() {
  return (
    <RouterProvider>
      <AppDataProvider>
        <Application />
      </AppDataProvider>
    </RouterProvider>
  );
}
