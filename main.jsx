import { useState, useEffect } from "react";
import { supabase } from "./supabase.js";

// Match Dashboard color tokens
const C = {
  bg: "#0d0d0d", surface: "#141414", surface2: "#1a1a1a",
  border: "#252525", text: "#d4d4d4", sub: "#888888", muted: "#444444",
  accent: "#c8a96e", positive: "#5a9e7a", negative: "#c46a6a", white: "#f0f0f0",
};

export default function AuthGuard({ children }) {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [allowed, setAllowed] = useState(null); // null = checking, true/false = decided
  const [allowedReason, setAllowedReason] = useState(null);

  useEffect(() => {
    // Get current session on mount
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setLoading(false);
    });

    // Subscribe to auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
    });

    return () => subscription.unsubscribe();
  }, []);

  // When session changes, verify email is on the allowlist
  useEffect(() => {
    if (!session?.user?.email) {
      setAllowed(null);
      return;
    }
    const email = session.user.email.toLowerCase();
    setAllowed(null);

    // Query the allowlist table — RLS allows authenticated users to read it
    supabase
      .from("allowed_emails")
      .select("email, active")
      .eq("email", email)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) {
          console.error("Allowlist check failed:", error);
          setAllowed(false);
          setAllowedReason("Erro ao verificar permissão. Contate o administrador.");
          return;
        }
        if (!data) {
          setAllowed(false);
          setAllowedReason(`O email ${email} não está autorizado.`);
          return;
        }
        if (!data.active) {
          setAllowed(false);
          setAllowedReason(`O acesso para ${email} foi desativado.`);
          return;
        }
        setAllowed(true);
      });
  }, [session]);

  // Loading session
  if (loading) {
    return (
      <FullScreen>
        <Spinner/>
        <Text>Carregando…</Text>
      </FullScreen>
    );
  }

  // No session — show login
  if (!session) return <LoginScreen/>;

  // Session exists, checking allowlist
  if (allowed === null) {
    return (
      <FullScreen>
        <Spinner/>
        <Text>Verificando permissões…</Text>
      </FullScreen>
    );
  }

  // Email not on allowlist
  if (allowed === false) {
    return <DeniedScreen reason={allowedReason} email={session.user.email} />;
  }

  // Authenticated and allowed
  return (
    <>
      <UserBar session={session}/>
      {children}
    </>
  );
}

// ── Login screen with magic link ──────────────────────────────────────────────
function LoginScreen() {
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState(null);

  const sendLink = async () => {
    if (!email.trim()) return;
    setSending(true);
    setErr(null);
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim().toLowerCase(),
      options: {
        emailRedirectTo: window.location.origin,
        shouldCreateUser: true, // Magic link creates user; allowlist still gates access after login
      },
    });
    setSending(false);
    if (error) {
      setErr(error.message);
    } else {
      setSent(true);
    }
  };

  return (
    <FullScreen>
      <div style={{
        background: C.surface, border: `1px solid ${C.border}`, borderRadius: 8,
        padding: "32px 36px", maxWidth: 420, width: "92%",
        boxShadow: "0 4px 32px rgba(0,0,0,0.4)",
      }}>
        {/* Brand */}
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 28 }}>
          <div style={{ width: 4, height: 28, background: C.accent, borderRadius: 2 }}/>
          <div>
            <div style={{ fontSize: 17, fontWeight: 600, color: C.white, letterSpacing: "0.01em" }}>
              Plural Dividendos <span style={{ color: C.accent }}>FIA</span>
            </div>
            <div style={{ fontSize: 10, color: C.sub, letterSpacing: "0.12em", textTransform: "uppercase", marginTop: 2 }}>
              Plural Gestão · Dashboard
            </div>
          </div>
        </div>

        {!sent ? (
          <>
            <div style={{ fontSize: 13, color: C.text, marginBottom: 6, fontWeight: 500 }}>
              Acesso restrito ao time
            </div>
            <div style={{ fontSize: 11, color: C.sub, marginBottom: 20, lineHeight: 1.5 }}>
              Digite seu email corporativo para receber o link de acesso.
            </div>

            <input
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              onKeyDown={e => e.key === "Enter" && sendLink()}
              placeholder="seu.email@plural.com.br"
              autoFocus
              style={{
                width: "100%", background: C.surface2, border: `1px solid ${C.border}`,
                borderRadius: 5, padding: "10px 14px", color: C.text, fontSize: 13,
                fontFamily: "inherit", outline: "none", marginBottom: 12,
              }}
            />

            <button
              onClick={sendLink}
              disabled={sending || !email.trim()}
              style={{
                width: "100%", background: !email.trim() || sending ? C.muted : C.accent,
                border: "none", borderRadius: 5, color: !email.trim() || sending ? C.sub : "#000",
                padding: "11px", cursor: !email.trim() || sending ? "not-allowed" : "pointer",
                fontSize: 12, fontFamily: "inherit", fontWeight: 700,
                letterSpacing: "0.06em", textTransform: "uppercase",
                transition: "background 0.15s",
              }}
            >
              {sending ? "Enviando…" : "Enviar link de acesso"}
            </button>

            {err && (
              <div style={{
                marginTop: 14, padding: "8px 12px", fontSize: 11,
                background: C.negative + "15", border: `1px solid ${C.negative}55`,
                borderRadius: 4, color: C.negative,
              }}>{err}</div>
            )}
          </>
        ) : (
          <>
            <div style={{
              padding: "16px 18px", marginBottom: 16,
              background: C.positive + "15", border: `1px solid ${C.positive}55`, borderRadius: 5,
            }}>
              <div style={{ fontSize: 13, color: C.positive, fontWeight: 600, marginBottom: 4 }}>
                ✓ Link enviado
              </div>
              <div style={{ fontSize: 11, color: C.text, lineHeight: 1.5 }}>
                Verifique sua caixa de entrada em <strong>{email}</strong> e clique no link recebido para acessar o dashboard.
                O link é válido por 1 hora.
              </div>
            </div>
            <button
              onClick={() => { setSent(false); setEmail(""); }}
              style={{
                width: "100%", background: "transparent", border: `1px solid ${C.muted}`,
                borderRadius: 5, color: C.sub, padding: "9px", cursor: "pointer",
                fontSize: 11, fontFamily: "inherit", letterSpacing: "0.04em",
              }}
            >
              Usar outro email
            </button>
          </>
        )}

        <div style={{ marginTop: 24, fontSize: 9, color: C.muted, textAlign: "center", letterSpacing: "0.08em", textTransform: "uppercase" }}>
          Uso interno restrito · Plural Gestão
        </div>
      </div>
    </FullScreen>
  );
}

// ── Denied screen (email not on allowlist) ────────────────────────────────────
function DeniedScreen({ reason, email }) {
  const signOut = async () => {
    await supabase.auth.signOut();
  };

  return (
    <FullScreen>
      <div style={{
        background: C.surface, border: `1px solid ${C.negative}55`, borderRadius: 8,
        padding: "32px 36px", maxWidth: 440, width: "92%", textAlign: "center",
      }}>
        <div style={{ fontSize: 36, marginBottom: 14 }}>⚠</div>
        <div style={{ fontSize: 16, fontWeight: 600, color: C.negative, marginBottom: 10 }}>
          Acesso negado
        </div>
        <div style={{ fontSize: 12, color: C.text, lineHeight: 1.6, marginBottom: 22 }}>
          {reason || "Seu email não tem permissão para acessar este dashboard."}
        </div>
        <button onClick={signOut} style={{
          background: "transparent", border: `1px solid ${C.muted}`, borderRadius: 5,
          color: C.sub, padding: "9px 22px", cursor: "pointer",
          fontSize: 11, fontFamily: "inherit", letterSpacing: "0.04em",
        }}>
          Sair e tentar outro email
        </button>
        <div style={{ marginTop: 18, fontSize: 10, color: C.muted, fontStyle: "italic" }}>
          Para solicitar acesso, contate Adler ou o administrador da Plural.
        </div>
      </div>
    </FullScreen>
  );
}

// ── User bar (small status strip at the very top) ────────────────────────────
function UserBar({ session }) {
  const signOut = async () => {
    await supabase.auth.signOut();
  };
  const email = session.user.email;
  return (
    <div style={{
      background: "#000", borderBottom: `1px solid ${C.border}`,
      padding: "5px 28px", display: "flex", alignItems: "center", gap: 10,
      fontSize: 10, color: C.muted, letterSpacing: "0.06em",
    }}>
      <div style={{ width: 5, height: 5, borderRadius: "50%", background: C.positive }}/>
      <span style={{ fontFamily: "monospace", color: C.sub }}>{email}</span>
      <button onClick={signOut} style={{
        marginLeft: "auto", background: "transparent", border: "none",
        color: C.muted, cursor: "pointer", fontSize: 10, fontFamily: "inherit",
        textTransform: "uppercase", letterSpacing: "0.08em",
        padding: "2px 6px",
      }}
      onMouseEnter={e => e.target.style.color = C.negative}
      onMouseLeave={e => e.target.style.color = C.muted}
      >
        Sair
      </button>
    </div>
  );
}

// ── Shared primitives ─────────────────────────────────────────────────────────
function FullScreen({ children }) {
  return (
    <div style={{
      minHeight: "100vh", background: C.bg, color: C.text,
      fontFamily: "'Inter', 'Helvetica Neue', sans-serif",
      display: "flex", alignItems: "center", justifyContent: "center",
      flexDirection: "column", gap: 14, padding: "20px",
    }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&display=swap');
        * { box-sizing: border-box; }
        @keyframes spin { from{transform:rotate(0deg)} to{transform:rotate(360deg)} }
      `}</style>
      {children}
    </div>
  );
}

function Spinner() {
  return (
    <div style={{
      width: 24, height: 24,
      border: `2px solid ${C.accent}`, borderTopColor: "transparent",
      borderRadius: "50%", animation: "spin 0.8s linear infinite",
    }}/>
  );
}

function Text({ children }) {
  return <div style={{ fontSize: 12, color: C.sub, letterSpacing: "0.06em" }}>{children}</div>;
}
