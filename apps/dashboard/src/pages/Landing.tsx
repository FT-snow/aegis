import { useEffect, useLayoutEffect, useRef, useState } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { HairlineHero } from "../hero";
import { Link } from "../router";
import { useAppData } from "../appdata";
import { startDemoMode } from "../demo";
import { Consequences, RequestFacts } from "../approval";
import { FailingRules, PassportCard, usdc } from "../receipt";
import { decisionLabel, type SampleReceipt } from "../passport";
import { truncateMiddle } from "../format";
import samples from "../samples.json";

gsap.registerPlugin(ScrollTrigger);

const RECEIPTS = samples.receipts as unknown as SampleReceipt[];
const HELD = RECEIPTS[3];
const DEMO_WALLET_ADDRESS = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

const LIMITS = [
  ["Has it been audited?", "No. The contracts, the gateway and this dashboard are an unaudited prototype."],
  ["Can I use real money?", "No. Aegis supports the Base Sepolia testnet only, and mainnet is rejected on purpose. Test tokens have no value."],
  ["Is an “allowed” receipt enough to pay?", "No. The gateway's answer is advice. The account contract checks the session key, limits and allowlist again before anything moves."],
  ["Who holds the keys?", "You do. Owner and session signing keys stay in the browser. Aegis never asks for your owner private key."],
  ["Does the risk score change my limits?", "Not by itself. A proposed restriction does nothing until the risk controller signs it and it is confirmed on chain. It can only tighten."],
  ["What is still unfinished?", "Live updates in the dashboard, the contract security test run, and a full acceptance test on the live testnet."],
] as const;

function ReceiptChain() {
  const [openIndex, setOpenIndex] = useState(2);
  return (
    <ol className="chain" data-ui>
      {RECEIPTS.map(({ passport, merchant }, index) => {
        const label = decisionLabel(passport.evaluation.result);
        const open = openIndex === index;
        return (
          <li key={passport.passportHash} className="chain-row" data-open={open}>
            <button type="button" aria-expanded={open} aria-controls={`chain-${index}`} onClick={() => setOpenIndex(open ? -1 : index)}>
              <span className="chain-name">{merchant}</span>
              <span className="chain-amount num">{usdc(passport.intent.amount)}</span>
              <span className="chain-status" data-tone={label.tone}>{label.text}</span>
            </button>
            <div id={`chain-${index}`} className="chain-detail" hidden={!open}>
              <div>
                <p>“{passport.intent.reason}”</p>
                <FailingRules rules={passport.evaluation.trace} />
              </div>
              <dl>
                <div><dt>Seal of no. {passport.sequence}</dt><dd><code>{truncateMiddle(passport.passportHash, 14, 10)}</code></dd></div>
                <div><dt>{passport.previousHash ? `Contains the seal of no. ${passport.sequence - 1}` : "First in the chain"}</dt><dd><code>{passport.previousHash ? truncateMiddle(passport.previousHash, 14, 10) : "No earlier receipt"}</code></dd></div>
              </dl>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function Landing() {
  const { authStatus, demoMode } = useAppData();
  const signedIn = authStatus === "authenticated";
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => { document.title = "AEGIS · A receipt for every agent payment"; }, []);

  useLayoutEffect(() => {
    if (!root.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const context = gsap.context(() => {
      gsap.from(".hero-copy > *", { autoAlpha: 0, y: 20, duration: 0.6, stagger: 0.08, ease: "power3.out" });
      gsap.from(".hero-passport", { autoAlpha: 0, y: 36, rotation: 1.5, duration: 0.9, ease: "power3.out", delay: 0.1 });
      gsap.utils.toArray<HTMLElement>("[data-rise]").forEach((group) => {
        gsap.from(group.children, {
          autoAlpha: 0, y: 24, duration: 0.6, stagger: 0.07, ease: "power3.out",
          scrollTrigger: { trigger: group, start: "top 88%", once: true },
        });
      });
    }, root);
    return () => context.revert();
  }, []);

  return (
    <div className="landing" ref={root}>
      <a className="skip-link" href="#landing-main">Skip to content</a>
      <header className="landing-top">
        <Link to="/" className="landing-brand" aria-label="AEGIS home">AEGIS<span>.</span></Link>
        <nav aria-label="Main">
          <a href="#chain" className="landing-link landing-link-wide">Receipts</a>
          <a href="#approve" className="landing-link landing-link-wide">Approvals</a>
          <a href="#limits" className="landing-link">Limits</a>
          <Link to={signedIn ? "/overview" : "/login"} className="landing-link">{signedIn ? "Workspace" : "Sign in"}</Link>
        </nav>
      </header>

      <main id="landing-main">
        <section className="hero">
          <div className="hero-copy">
            <h1>A receipt for every agent payment</h1>
            <p className="lead">Aegis is a wallet for AI agents that follows your rules. Each payment an agent proposes is allowed, held for you or blocked, and the decision is sealed in a Decision Passport.</p>
            <div className="hero-actions">
              {demoMode
                ? <Link to="/overview" className="button button-primary button-large">Return to the demo</Link>
                : signedIn
                  ? <Link to="/overview" className="button button-primary button-large">Open workspace</Link>
                  : <a href="/demo" className="button button-primary button-large" onClick={() => startDemoMode()}>Try the demo</a>}
              {!signedIn && <Link to="/login" className="button button-secondary button-large">Sign in</Link>}
            </div>
            <p className="hero-note"><strong>Testnet prototype, not audited.</strong> It runs on Base Sepolia with test tokens. The demo uses sample data and sends nothing.</p>
          </div>
          <div className="hero-passport" data-ui>
            <PassportCard
              tamper sample headingLevel={2}
              decision={HELD.passport.evaluation.result} amount={HELD.passport.intent.amount} recipient={HELD.passport.intent.recipient}
              merchant={HELD.merchant} agentName="Budget Keeper" issuedAt={HELD.passport.issuedAt} rules={HELD.passport.evaluation.trace}
              hash={HELD.passport.passportHash} receipt={HELD.passport} expectedPreviousHash={RECEIPTS[2].passport.passportHash}
            />
          </div>
        </section>

        <section id="chain" className="landing-section">
          <div className="section-head" data-rise>
            <h2>Each receipt seals the last</h2>
            <p>A passport contains the seal of the one before it. Edit or remove an old decision and every later link stops matching. These four samples were issued by the project's own policy evaluator.</p>
          </div>
          <ReceiptChain />
        </section>

        <section id="approve" className="landing-section approve">
          <div className="section-side" data-rise>
            <h2>Know what you approve</h2>
            <p>When a payment falls outside the policy, it waits. You see the amount, the full address, the agent's reason and the exact rule that stopped it.</p>
            <p>Approving is a single exception. It does not widen the agent's limits.</p>
            <a href="/approvals" className="button button-secondary button-large" onClick={() => { if (!signedIn) startDemoMode(); }}>{signedIn ? "Open approvals" : "Decide this one in the demo"}</a>
          </div>
          <div className="panel request" data-ui>
            <RequestFacts headingLevel={3} request={{
              amount: HELD.passport.intent.amount, recipient: HELD.passport.intent.recipient, merchant: HELD.merchant, agentName: "Budget Keeper",
              walletAddress: DEMO_WALLET_ADDRESS, reason: HELD.passport.intent.reason ?? "", rules: HELD.passport.evaluation.trace,
            }} />
            <Consequences simulated={false} request={{
              amount: HELD.passport.intent.amount, recipient: HELD.passport.intent.recipient, merchant: HELD.merchant, agentName: "Budget Keeper",
              walletAddress: DEMO_WALLET_ADDRESS, reason: "", rules: [],
            }} />
          </div>
        </section>

        <section className="landing-section authority">
          <div className="authority-figure" aria-hidden="true"><HairlineHero /></div>
          <div>
            <h2>The contract has the last word</h2>
            <ol className="path" data-rise>
              <li><strong>The agent proposes.</strong> Its request is treated as untrusted, whatever the model says.</li>
              <li><strong>The gateway checks.</strong> It compares the payment with your policy and scores the risk.</li>
              <li><strong>The passport is sealed.</strong> Policy, payment, rule results and the previous seal go into one hash.</li>
              <li><strong>The account contract enforces.</strong> It checks the signature, limits and allowlist itself. Only this step can move funds.</li>
            </ol>
          </div>
        </section>

        <section id="limits" className="landing-section">
          <h2>What it is not, yet</h2>
          <dl className="answers">
            {LIMITS.map(([question, answer]) => <div key={question} data-rise><dt>{question}</dt><dd>{answer}</dd></div>)}
          </dl>
        </section>
      </main>

      <footer className="landing-footer">
        <div>
          <p>Unaudited prototype on the Base Sepolia testnet. Do not send real funds.</p>
          <nav aria-label="Footer">
            {!demoMode && !signedIn && <a href="/demo" className="landing-link" onClick={() => startDemoMode()}>Try the demo</a>}
            <Link to={signedIn ? "/overview" : "/login"} className="landing-link">{signedIn ? "Workspace" : "Sign in"}</Link>
          </nav>
        </div>
        <p className="wordmark" aria-hidden="true">AEGIS<span>.</span></p>
      </footer>
    </div>
  );
}
