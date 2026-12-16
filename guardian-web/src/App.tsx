import React, { useEffect, useState, useCallback } from "react";
import { Session } from "@supabase/supabase-js";
import { CardNav } from "./components/navigation/CardNav";
import { LineSidebar } from "./components/navigation/LineSidebar";
import { SwipeToast } from "./components/feedback/SwipeToast";
import { Overview } from "./pages/Overview";
import { Incidents } from "./pages/Incidents";
import { IncidentDetail } from "./pages/IncidentDetail";
import { Journeys } from "./pages/Journeys";
import { Contacts } from "./pages/Contacts";
import { Settings } from "./pages/Settings";
import {
  acknowledgeIncident,
  fetchGuardians,
  fetchIncidents,
  fetchJourneys,
  fetchLinkedLiveLocations,
  Guardian,
  healthCheck,
  Incident,
  Journey,
  LinkedUserLiveLocation,
} from "./services/api";
import { isSupabaseConfigured, supabase } from "./services/supabase";

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  const [activeRoute, setActiveRoute] = useState("overview");
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [journeys, setJourneys] = useState<Journey[]>([]);
  const [guardians, setGuardians] = useState<Guardian[]>([]);
  const [linkedLocations, setLinkedLocations] = useState<LinkedUserLiveLocation[]>([]);
  const [loadingLocations, setLoadingLocations] = useState(true);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [backendHealthy, setBackendHealthy] = useState(true);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [isOffline, setIsOffline] = useState(typeof navigator !== "undefined" ? !navigator.onLine : false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const toggleTheme = () => {
    const nextTheme = theme === "dark" ? "light" : "dark";
    setTheme(nextTheme);
    document.documentElement.setAttribute("data-theme", nextTheme);
  };

  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (mounted) {
        setSession(data.session);
        setAuthLoading(false);
      }
    });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (mounted) {
        setSession(nextSession);
        setAuthLoading(false);
      }
    });

    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    return () => {
      mounted = false;
      subscription.unsubscribe();
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const loadData = useCallback(async () => {
    if (!session) return;

    const health = await healthCheck();
    setBackendHealthy(health.status === "ok");

    const [incRes, liveRes, jnys, gds] = await Promise.all([
      fetchIncidents(),
      fetchLinkedLiveLocations(),
      fetchJourneys(),
      fetchGuardians(),
    ]);

    if (incRes.authError || liveRes.authError) {
      setPermissionDenied(true);
    } else {
      setPermissionDenied(false);
    }

    if (incRes.networkError || liveRes.networkError) {
      setLocationError("Could not reach backend API. Showing last received location.");
    } else {
      setLocationError(null);
    }

    setIncidents(incRes.items);
    setLinkedLocations(liveRes.items);
    setJourneys(jnys);
    setGuardians(gds);
    setLoadingLocations(false);
  }, [session]);

  useEffect(() => {
    if (!session) return;
    loadData();
    const interval = setInterval(loadData, 4000);

    // Subscribe to Supabase Realtime updates (RLS restricts rows to accepted guardians)
    const channel = supabase
      .channel(`guardian-live-${session.user.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "user_live_locations" },
        () => {
          loadData();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "incidents" },
        () => {
          loadData();
        }
      )
      .subscribe((status) => {
        setRealtimeConnected(status === "SUBSCRIBED");
      });

    return () => {
      clearInterval(interval);
      supabase.removeChannel(channel);
      setRealtimeConnected(false);
    };
  }, [session, loadData]);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setSigningIn(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) setAuthError(error.message);
    } catch (err: any) {
      setAuthError(err?.message || "Failed to sign in.");
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    setIncidents([]);
    setLinkedLocations([]);
  };

  const handleNavigate = (route: string, id?: string) => {
    setActiveRoute(route);
    if (id) setSelectedIncidentId(id);
  };

  const handleAcknowledge = async (id: string) => {
    const ok = await acknowledgeIncident(id, "Acknowledged by Guardian on Web Portal");
    setToastMessage(
      ok
        ? "🟢 Incident Acknowledged! Updated user's status."
        : "⚠️ Could not acknowledge incident (check connection or permissions)."
    );
    loadData();
  };

  if (authLoading) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", backgroundColor: "var(--color-background)", color: "var(--color-text-secondary)" }}>
        Initializing Guardian session...
      </div>
    );
  }

  if (!session) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: "24px", backgroundColor: "var(--color-background)", color: "var(--color-text-primary)" }}>
        <form
          onSubmit={handleSignIn}
          style={{
            width: "100%",
            maxWidth: "400px",
            backgroundColor: "var(--color-surface)",
            border: "1px solid var(--color-border)",
            borderRadius: "var(--radius-lg)",
            padding: "28px",
            display: "flex",
            flexDirection: "column",
            gap: "14px",
          }}
        >
          <h1 style={{ fontSize: "22px", fontWeight: 800 }}>Citizen Safety Guardian Portal</h1>
          <p style={{ fontSize: "13px", color: "var(--color-text-secondary)" }}>
            Sign in with your guardian account to view linked users' live emergency locations.
          </p>

          {!isSupabaseConfigured && (
            <div style={{ padding: "10px", borderRadius: "var(--radius-sm)", backgroundColor: "var(--color-warning-container)", color: "var(--color-warning)", fontSize: "12px" }}>
              Configure <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> in{" "}
              <code>guardian-web/.env.local</code>.
            </div>
          )}

          {authError && (
            <div style={{ padding: "10px", borderRadius: "var(--radius-sm)", backgroundColor: "var(--color-danger-container)", color: "var(--color-danger)", fontSize: "13px" }}>
              {authError}
            </div>
          )}

          <label style={{ fontSize: "13px", fontWeight: 600 }}>
            Email
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              style={inputStyle}
              placeholder="guardian@example.com"
            />
          </label>

          <label style={{ fontSize: "13px", fontWeight: 600 }}>
            Password
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              style={inputStyle}
              placeholder="••••••••"
            />
          </label>

          <button
            type="submit"
            disabled={signingIn}
            style={{
              marginTop: "6px",
              padding: "12px",
              borderRadius: "var(--radius-md)",
              backgroundColor: "var(--color-primary)",
              color: "#ffffff",
              fontWeight: 700,
              fontSize: "14px",
            }}
          >
            {signingIn ? "Signing in..." : "Sign In"}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div style={{ minHeight: "100vh", backgroundColor: "var(--color-background)", color: "var(--color-text-primary)" }}>
      <CardNav
        activeRoute={activeRoute}
        onNavigate={handleNavigate}
        theme={theme}
        onToggleTheme={toggleTheme}
        userEmail={session.user.email}
        onSignOut={handleSignOut}
      />

      <div style={{ display: "flex", maxWidth: "1440px", margin: "0 auto" }}>
        <div className="desktop-sidebar">
          <LineSidebar activeRoute={activeRoute} onNavigate={handleNavigate} />
        </div>

        <main style={{ flex: 1, padding: "32px 24px", minWidth: 0 }}>
          {activeRoute === "overview" && (
            <Overview
              incidents={incidents}
              journeys={journeys}
              guardians={guardians}
              linkedLocations={linkedLocations}
              loadingLocations={loadingLocations}
              permissionDenied={permissionDenied}
              isOffline={isOffline}
              realtimeConnected={realtimeConnected}
              locationError={locationError}
              backendHealthy={backendHealthy}
              onNavigate={handleNavigate}
              onAcknowledge={handleAcknowledge}
            />
          )}

          {activeRoute === "incidents" && (
            <Incidents incidents={incidents} onNavigate={handleNavigate} onAcknowledge={handleAcknowledge} />
          )}

          {activeRoute === "incident-detail" && selectedIncidentId && (
            <IncidentDetail
              id={selectedIncidentId}
              linkedLocations={linkedLocations}
              isOffline={isOffline}
              realtimeConnected={realtimeConnected}
              onBack={() => handleNavigate("incidents")}
              onAcknowledge={handleAcknowledge}
            />
          )}

          {activeRoute === "journeys" && <Journeys journeys={journeys} />}

          {activeRoute === "contacts" && <Contacts guardians={guardians} />}

          {activeRoute === "settings" && <Settings theme={theme} onToggleTheme={toggleTheme} />}
        </main>
      </div>

      <SwipeToast message={toastMessage || ""} isOpen={!!toastMessage} onClose={() => setToastMessage(null)} />

      <style>{`
        @media (max-width: 850px) {
          .desktop-sidebar { display: none !important; }
        }
      `}</style>
    </div>
  );
}

const inputStyle: React.CSSProperties = {
  width: "100%",
  marginTop: "6px",
  padding: "10px 12px",
  borderRadius: "var(--radius-sm)",
  border: "1px solid var(--color-border)",
  backgroundColor: "var(--color-surface-variant)",
  color: "var(--color-text-primary)",
  fontSize: "14px",
};

export default App;
