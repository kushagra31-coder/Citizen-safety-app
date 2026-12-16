import React, { useEffect, useState } from "react";
import { MagicBento } from "../components/dashboard/MagicBento";
import { LatticeLoader } from "../components/ui/LatticeLoader";
import { SloshGauge } from "../components/visualizations/SloshGauge";
import { Radar } from "../components/visualizations/Radar";
import { LiveGuardianMap } from "../components/LiveGuardianMap";
import { Incident, Journey, Guardian, LinkedUserLiveLocation } from "../services/api";

interface OverviewProps {
  incidents: Incident[];
  journeys: Journey[];
  guardians: Guardian[];
  linkedLocations: LinkedUserLiveLocation[];
  loadingLocations?: boolean;
  permissionDenied?: boolean;
  isOffline?: boolean;
  realtimeConnected?: boolean;
  locationError?: string | null;
  backendHealthy: boolean;
  onNavigate: (route: string, id?: string) => void;
  onAcknowledge: (id: string) => void;
}

export const Overview: React.FC<OverviewProps> = ({
  incidents,
  journeys,
  guardians,
  linkedLocations,
  loadingLocations = false,
  permissionDenied = false,
  isOffline = false,
  realtimeConnected = false,
  locationError = null,
  backendHealthy,
  onNavigate,
  onAcknowledge,
}) => {
  const activeIncidents = incidents.filter((i) => i.status === "active" || i.status === "acknowledged");
  const activeJourneys = journeys.filter((j) => j.status === "in_progress");
  const acksCount = incidents.reduce((acc, curr) => acc + (curr.acknowledgements?.length || 0), 0);

  const [selectedOwnerId, setSelectedOwnerId] = useState<string | null>(null);

  useEffect(() => {
    if (linkedLocations.length === 0) {
      setSelectedOwnerId(null);
      return;
    }
    const stillExists = selectedOwnerId && linkedLocations.some((u) => u.owner_id === selectedOwnerId);
    if (!stillExists) {
      const emergencyFirst =
        linkedLocations.find((u) => u.location?.mode === "emergency" || u.active_incident_id) ||
        linkedLocations.find((u) => u.location?.is_sharing) ||
        linkedLocations[0];
      setSelectedOwnerId(emergencyFirst.owner_id);
    }
  }, [linkedLocations, selectedOwnerId]);

  const selectedLinked = linkedLocations.find((u) => u.owner_id === selectedOwnerId) || linkedLocations[0] || null;
  const selectedLoc = selectedLinked?.location;
  const hasSelectedCoords =
    selectedLoc && typeof selectedLoc.latitude === "number" && typeof selectedLoc.longitude === "number";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "28px" }}>
      {/* Active Incident Warning Alert Banner */}
      {activeIncidents.length > 0 && (
        <div
          style={{
            backgroundColor: "var(--color-danger-container)",
            border: "2px solid var(--color-danger)",
            borderRadius: "var(--radius-lg)",
            padding: "20px 24px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "12px",
            animation: "pulseGlow 2s infinite ease-in-out",
          }}
        >
          <div>
            <div style={{ fontSize: "12px", fontWeight: 700, color: "var(--color-danger)", textTransform: "uppercase" }}>
              🚨 EMERGENCY SOS ACTIVE
            </div>
            <h2 style={{ fontSize: "20px", fontWeight: 800, color: "var(--color-text-primary)", marginTop: "4px" }}>
              {selectedLinked?.display_name || activeIncidents[0].user_name || "Linked User"} triggered SOS via{" "}
              {activeIncidents[0].trigger}
            </h2>
            <p style={{ fontSize: "14px", color: "var(--color-text-secondary)", marginTop: "4px" }}>
              Started at {new Date(activeIncidents[0].started_at).toLocaleTimeString()} •{" "}
              {hasSelectedCoords
                ? `Lat: ${selectedLoc!.latitude!.toFixed(5)}, Lon: ${selectedLoc!.longitude!.toFixed(5)}`
                : "Awaiting GPS coordinates"}
            </p>
          </div>
          <div style={{ display: "flex", gap: "12px" }}>
            {activeIncidents[0].status === "active" && (
              <button
                onClick={() => onAcknowledge(activeIncidents[0].id)}
                className="focus-ring"
                style={{
                  padding: "12px 24px",
                  borderRadius: "var(--radius-md)",
                  backgroundColor: "var(--color-danger)",
                  color: "#ffffff",
                  fontSize: "15px",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Acknowledge Alert
              </button>
            )}
            <button
              onClick={() => onNavigate("incident-detail", activeIncidents[0].id)}
              className="focus-ring"
              style={{
                padding: "12px 20px",
                borderRadius: "var(--radius-md)",
                backgroundColor: "var(--color-surface)",
                border: "1px solid var(--color-danger)",
                color: "var(--color-text-primary)",
                fontSize: "14px",
                fontWeight: 600,
              }}
            >
              View Full Incident Info
            </button>
          </div>
        </div>
      )}

      {/* Sync Status Bar */}
      <LatticeLoader
        status={backendHealthy ? "success" : "error"}
        label={
          realtimeConnected
            ? "Connected to Citizen Safety Backend & Supabase Realtime Live Location Stream"
            : "Connected to Citizen Safety Backend (Auto-polling fallback active)"
        }
      />

      {/* Live Location Map Card for Linked Protected Users */}
      <div
        style={{
          backgroundColor: "var(--color-surface)",
          borderRadius: "var(--radius-lg)",
          border: "1px solid var(--color-border)",
          padding: "20px",
          display: "flex",
          flexDirection: "column",
          gap: "14px",
        }}
      >
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "12px" }}>
          <div>
            <h3 style={{ fontSize: "17px", fontWeight: 700 }}>Linked User Live Location</h3>
            <p style={{ fontSize: "13px", color: "var(--color-text-secondary)" }}>
              Updates live during SOS emergencies or when the user enables guardian sharing.
            </p>
          </div>

          {linkedLocations.length > 1 && (
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              {linkedLocations.map((item) => {
                const isSelected = item.owner_id === selectedLinked?.owner_id;
                return (
                  <button
                    key={item.owner_id}
                    onClick={() => setSelectedOwnerId(item.owner_id)}
                    style={{
                      padding: "6px 12px",
                      borderRadius: "var(--radius-sm)",
                      border: `1px solid ${isSelected ? "var(--color-primary)" : "var(--color-border)"}`,
                      backgroundColor: isSelected ? "var(--color-primary-container)" : "var(--color-surface-variant)",
                      color: isSelected ? "var(--color-primary)" : "var(--color-text-secondary)",
                      fontSize: "12px",
                      fontWeight: 600,
                    }}
                  >
                    {item.display_name || item.owner_id.slice(0, 8)}
                    {item.location?.mode === "emergency" ? " 🚨" : item.location?.is_sharing ? " 🟢" : ""}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {linkedLocations.length === 0 && !loadingLocations && !permissionDenied ? (
          <div style={{ padding: "24px", textAlign: "center", borderRadius: "var(--radius-md)", backgroundColor: "var(--color-surface-variant)", color: "var(--color-text-muted)" }}>
            No linked protected users yet. Ask a user to send you a guardian invite and accept it in Contacts.
          </div>
        ) : (
          <LiveGuardianMap
            ownerName={selectedLinked?.display_name || "Linked User"}
            mode={selectedLoc?.mode || (selectedLinked?.active_incident_id ? "emergency" : "off")}
            isSharing={Boolean(selectedLoc?.is_sharing || selectedLinked?.active_incident_id)}
            point={
              hasSelectedCoords
                ? {
                    latitude: selectedLoc!.latitude as number,
                    longitude: selectedLoc!.longitude as number,
                    accuracy_m: selectedLoc!.accuracy_m,
                    recorded_at: selectedLoc!.recorded_at,
                    server_received_at: selectedLoc!.server_received_at,
                  }
                : null
            }
            loading={loadingLocations}
            permissionDenied={permissionDenied}
            isOffline={isOffline}
            realtimeConnected={realtimeConnected}
            errorMessage={locationError}
          />
        )}
      </div>

      {/* Bento Grid */}
      <MagicBento
        activeIncidentsCount={activeIncidents.length}
        activeJourneysCount={activeJourneys.length}
        acknowledgementsCount={acksCount}
        guardiansCount={guardians.length}
        backendHealthy={backendHealthy}
        onNavigate={onNavigate}
      />

      {/* Secondary Dashboard Grid */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 280px", gap: "20px" }}>
        <div style={{ backgroundColor: "var(--color-surface)", borderRadius: "var(--radius-lg)", border: "1px solid var(--color-border)", padding: "24px" }}>
          <h3 style={{ fontSize: "16px", fontWeight: 700, marginBottom: "16px" }}>
            Protected User Status Overview
          </h3>
          <SloshGauge value={88} label="User Phone Battery & Connectivity Health" />
        </div>

        <div style={{ backgroundColor: "var(--color-surface)", borderRadius: "var(--radius-lg)", border: "1px solid var(--color-border)", padding: "24px", display: "flex", justifyContent: "center" }}>
          <Radar />
        </div>
      </div>
    </div>
  );
};
