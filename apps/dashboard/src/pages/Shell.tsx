import { useEffect, useRef, type ReactNode } from "react";
import Navbar from "../components/ui/navbar-02";
import { useAppData } from "../appdata";
import { useRouter } from "../router";

export function Shell({ children }: { children: ReactNode }) {
  const { demoMode } = useAppData();
  const { path } = useRouter();
  const main = useRef<HTMLElement>(null);
  const firstPath = useRef(path);

  // Client-side navigation does not move focus by itself, so keyboard users would stay in the menu.
  useEffect(() => {
    if (firstPath.current === path) return;
    firstPath.current = "";
    main.current?.focus({ preventScroll: true });
  }, [path]);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <Navbar />
      <p className="environment" data-demo={demoMode}>
        {demoMode
          ? <><strong>Demo workspace.</strong> Sample data kept in this browser. Nothing is signed or sent.</>
          : <><strong>Base Sepolia testnet.</strong> Unaudited prototype. Use test funds only.</>}
      </p>
      <main id="main-content" className="content-area" ref={main} tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}
