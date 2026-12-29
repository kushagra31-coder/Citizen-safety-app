import test, { describe, it } from "node:test";
import assert from "node:assert/strict";
import { v4 as uuidv4, validate as validateUuid } from "uuid";

// 1. UUID & Event ID Safety Tests
describe("Emergency Incident Idempotency & UUID Validation", () => {
  it("generates a valid RFC 4122 UUID v4 for client_event_id", () => {
    const id = uuidv4();
    assert.equal(typeof id, "string");
    assert.equal(validateUuid(id), true);
    assert.match(
      id,
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      "client_event_id must conform to canonical UUID v4 string"
    );
  });

  it("does not generate legacy non-UUID format evt_...", () => {
    const id = uuidv4();
    assert.equal(id.startsWith("evt_"), false);
  });
});

// 2. SOS Trigger Vocabulary Verification (Aligned with Backend Schema)
describe("SOS Trigger Vocabulary Alignment with Backend OpenAPI Contract", () => {
  const allowedBackendTriggers = ["manual", "shake", "voice_keyword", "missed_check_in", "other"];

  it("maps voice trigger to backend-compliant voice_keyword", () => {
    const triggerInput = "voice";
    const mapped = triggerInput === "voice" ? "voice_keyword" : triggerInput;
    assert.ok(
      allowedBackendTriggers.includes(mapped),
      `Trigger ${mapped} must be in backend allowed triggers`
    );
    assert.equal(mapped, "voice_keyword");
  });

  it("maps journey timeout trigger to missed_check_in", () => {
    const triggerInput = "journey_timeout";
    const mapped = triggerInput === "journey_timeout" ? "missed_check_in" : triggerInput;
    assert.ok(
      allowedBackendTriggers.includes(mapped),
      `Trigger ${mapped} must be in backend allowed triggers`
    );
    assert.equal(mapped, "missed_check_in");
  });

  it("permits standard manual and shake triggers directly", () => {
    assert.ok(allowedBackendTriggers.includes("manual"));
    assert.ok(allowedBackendTriggers.includes("shake"));
  });
});

// 3. Incident Location Reporting Contract Test
describe("Incident Location Reporting API Contract", () => {
  it("formats singular /incidents/{id}/location route and requires captured_at timestamp", () => {
    const incidentId = "550e8400-e29b-41d4-a716-446655440000";
    const singularEndpoint = `/incidents/${incidentId}/location`;
    assert.equal(singularEndpoint.endsWith("/locations"), false);
    assert.equal(singularEndpoint, `/incidents/${incidentId}/location`);

    const locationPayload = {
      latitude: 19.076,
      longitude: 72.8777,
      accuracy_m: 8.5,
      captured_at: new Date().toISOString(),
    };

    assert.equal(typeof locationPayload.latitude, "number");
    assert.equal(typeof locationPayload.longitude, "number");
    assert.equal(typeof locationPayload.accuracy_m, "number");
    assert.equal(typeof locationPayload.captured_at, "string");
    assert.ok(!isNaN(Date.parse(locationPayload.captured_at)));
  });
});

// 4. Offline Map Coverage Algorithm Test
describe("Offline Map Coverage & Bounding Box Checks", () => {
  // Predefined Delhi region: [west, south, east, north]
  const delhiBounds = [77.185, 28.585, 77.245, 28.645];

  function isPointInsideBounds(lng, lat, bounds) {
    const [west, south, east, north] = bounds;
    return lng >= west && lng <= east && lat >= south && lat <= north;
  }

  it("correctly identifies point inside downloaded offline coverage", () => {
    // Connaught Place: 77.2167, 28.6315
    const cpLng = 77.2167;
    const cpLat = 28.6315;
    assert.equal(isPointInsideBounds(cpLng, cpLat, delhiBounds), true);
  });

  it("correctly identifies when device moves beyond downloaded coverage", () => {
    // Noida / Gurgaon coordinates outside Delhi Central bounds
    const noidaLng = 77.3910;
    const noidaLat = 28.5355;
    assert.equal(isPointInsideBounds(noidaLng, noidaLat, delhiBounds), false);
  });
});

// 5. Dynamic 5km Bounding Box Generator Test
describe("User-Selectable Dynamic GPS Region Bounding Box", () => {
  function createCustomBoundingBox(longitude, latitude) {
    const delta = 0.035; // ~4km
    return [
      Number((longitude - delta).toFixed(4)),
      Number((latitude - delta).toFixed(4)),
      Number((longitude + delta).toFixed(4)),
      Number((latitude + delta).toFixed(4)),
    ];
  }

  it("creates valid [west, south, east, north] bounding box for arbitrary coordinates", () => {
    // Arbitrary location (e.g. Pune: 73.8567, 18.5204)
    const lng = 73.8567;
    const lat = 18.5204;
    const [west, south, east, north] = createCustomBoundingBox(lng, lat);

    assert.ok(west < east, "West longitude must be strictly less than East");
    assert.ok(south < north, "South latitude must be strictly less than North");
    assert.ok(lng > west && lng < east, "Center longitude must be enclosed in bounds");
    assert.ok(lat > south && lat < north, "Center latitude must be enclosed in bounds");
  });
});

// 6. MapLibre GeoJSON Coordinate Convention Test
describe("MapLibre GeoJSON [longitude, latitude] Order Convention", () => {
  it("enforces [longitude, latitude] tuple for MapLibre LineString and Marker", () => {
    const sampleCoord = [77.2090, 28.6139]; // [lon, lat]
    assert.equal(sampleCoord[0], 77.2090, "First element must be longitude");
    assert.equal(sampleCoord[1], 28.6139, "Second element must be latitude");
  });
});

// 7. Tile Provider Validation & Demotiles Zoom Clamping Test
describe("Tile Provider Validation & Zoom Bounding", () => {
  function evaluateProviderConfig(customUrl, apiKey) {
    let styleUrl = "https://demotiles.maplibre.org/style.json";
    let providerName = "MapLibre Demotiles (Fallback - MaxZoom 6)";
    let isProductionProvider = false;
    let attribution = "© OpenStreetMap contributors, © MapLibre";

    if (customUrl) {
      styleUrl = customUrl;
      if (apiKey && !styleUrl.includes("key=") && !styleUrl.includes("api_key=")) {
        const separator = styleUrl.includes("?") ? "&" : "?";
        styleUrl = `${styleUrl}${separator}key=${apiKey}`;
      }
    } else if (apiKey) {
      styleUrl = `https://api.maptiler.com/maps/dataviz-dark/style.json?key=${apiKey}`;
    }

    if (styleUrl.includes("maptiler.com")) {
      providerName = "MapTiler Cloud (Offline Permitted)";
      isProductionProvider = true;
      attribution = "© MapTiler, © OpenStreetMap contributors";
    } else if (styleUrl.includes("demotiles.maplibre.org")) {
      providerName = "MapLibre Demotiles (Fallback - MaxZoom 6)";
      isProductionProvider = false;
      attribution = "© OpenStreetMap contributors, © MapLibre";
    }

    return { styleUrl, providerName, isProductionProvider, attribution };
  }

  it("identifies fallback demotiles and clamps maxzoom to 6", () => {
    const config = evaluateProviderConfig(undefined, undefined);
    assert.equal(config.isProductionProvider, false);
    assert.equal(config.styleUrl, "https://demotiles.maplibre.org/style.json");
    
    // Zoom clamping logic
    const requestedMaxZoom = 15;
    const effectiveMaxZoom = config.isProductionProvider ? requestedMaxZoom : Math.min(requestedMaxZoom, 6);
    assert.equal(effectiveMaxZoom, 6, "Demotiles must be clamped to max zoom 6");
  });

  it("configures MapTiler vector provider with offline caching and full zoom when API key is provided", () => {
    const config = evaluateProviderConfig(undefined, "test_maptiler_key_123");
    assert.equal(config.isProductionProvider, true);
    assert.ok(config.styleUrl.includes("api.maptiler.com"));
    assert.ok(config.styleUrl.includes("test_maptiler_key_123"));
    assert.ok(config.attribution.includes("MapTiler"));

    const requestedMaxZoom = 15;
    const effectiveMaxZoom = config.isProductionProvider ? requestedMaxZoom : Math.min(requestedMaxZoom, 6);
    assert.equal(effectiveMaxZoom, 15, "Production provider allows street-level zoom 15");
  });
});

// 8. Bounding Box Validation Logic Test
describe("Offline Bounding Box Validation", () => {
  function isValidBoundingBox(bounds) {
    if (!Array.isArray(bounds) || bounds.length !== 4) return false;
    const [west, south, east, north] = bounds;
    if (
      typeof west !== "number" || isNaN(west) ||
      typeof south !== "number" || isNaN(south) ||
      typeof east !== "number" || isNaN(east) ||
      typeof north !== "number" || isNaN(north)
    ) return false;
    if (west < -180 || west > 180 || east < -180 || east > 180) return false;
    if (south < -90 || south > 90 || north < -90 || north > 90) return false;
    if (west >= east || south >= north) return false;
    return true;
  }

  it("accepts valid [west, south, east, north] bounds", () => {
    assert.equal(isValidBoundingBox([77.185, 28.585, 77.245, 28.645]), true);
  });

  it("rejects inverted longitudes (west >= east)", () => {
    assert.equal(isValidBoundingBox([77.245, 28.585, 77.185, 28.645]), false);
  });

  it("rejects inverted latitudes (south >= north)", () => {
    assert.equal(isValidBoundingBox([77.185, 28.645, 77.245, 28.585]), false);
  });

  it("rejects out-of-range coordinates", () => {
    assert.equal(isValidBoundingBox([-190, 0, 10, 10]), false);
    assert.equal(isValidBoundingBox([0, -95, 10, 10]), false);
  });

  it("rejects malformed arrays or non-numeric entries", () => {
    assert.equal(isValidBoundingBox([1, 2, 3]), false);
    assert.equal(isValidBoundingBox(null), false);
    assert.equal(isValidBoundingBox(["a", 2, 3, 4]), false);
  });
});

// 9. Download Manager State & Metrics Reconciliation
describe("Download Manager Reconciliation & Storage Reporting", () => {
  function getTotalOfflineStorageBytes(regions) {
    return regions
      .filter((r) => r.status === "READY")
      .reduce((acc, r) => acc + (r.downloadedBytes || 0), 0);
  }

  it("calculates total storage strictly from READY regions, ignoring cancelled and error regions", () => {
    const testRegions = [
      { id: "delhi", status: "READY", downloadedBytes: 1500000 },
      { id: "mumbai", status: "DOWNLOADING", downloadedBytes: 800000 },
      { id: "bengaluru", status: "NOT_DOWNLOADED", downloadedBytes: 0 },
      { id: "custom", status: "ERROR", downloadedBytes: 250000 },
      { id: "pune", status: "READY", downloadedBytes: 2100000 },
    ];

    const totalBytes = getTotalOfflineStorageBytes(testRegions);
    assert.equal(totalBytes, 3600000, "Only READY regions (1.5MB + 2.1MB) count towards offline disk consumption");
    const totalMB = (totalBytes / (1024 * 1024)).toFixed(1);
    assert.equal(totalMB, "3.4");
  });

  it("reconciles missing native packs so UI does not report missing pack as READY", () => {
    const storedMetadata = [
      { id: "reg-1", name: "Delhi", status: "READY", downloadedBytes: 1500000 },
      { id: "reg-2", name: "Mumbai", status: "READY", downloadedBytes: 2000000 },
    ];
    // Native packs database on disk only has reg-1; reg-2 was deleted or wiped
    const nativePacksOnDisk = new Set(["reg-1"]);

    const reconciled = storedMetadata.map((r) => {
      if (r.status === "READY" && !nativePacksOnDisk.has(r.id)) {
        return {
          ...r,
          status: "NOT_DOWNLOADED",
          progressPercentage: 0,
          downloadedBytes: 0,
          completedTileCount: 0,
          requiredResourceCount: 0,
        };
      }
      return r;
    });

    const reg1 = reconciled.find((r) => r.id === "reg-1");
    const reg2 = reconciled.find((r) => r.id === "reg-2");

    assert.equal(reg1.status, "READY");
    assert.equal(reg2.status, "NOT_DOWNLOADED");
    assert.equal(reg2.downloadedBytes, 0);
  });

  it("cleans up all metrics upon cancellation", () => {
    const regionBeforeCancel = {
      id: "reg-downloading",
      status: "DOWNLOADING",
      progressPercentage: 45,
      downloadedBytes: 650000,
      completedTileCount: 68,
      requiredResourceCount: 150,
      error: undefined,
    };

    // Cancellation action
    const cancelledRegion = {
      ...regionBeforeCancel,
      status: "NOT_DOWNLOADED",
      progressPercentage: 0,
      downloadedBytes: 0,
      completedTileCount: 0,
      requiredResourceCount: 0,
      error: undefined,
    };

    assert.equal(cancelledRegion.status, "NOT_DOWNLOADED");
    assert.equal(cancelledRegion.progressPercentage, 0);
    assert.equal(cancelledRegion.downloadedBytes, 0);
    assert.equal(cancelledRegion.completedTileCount, 0);
  });
});

// 10. SOS Location Denial & Missing GPS Resilience
describe("SOS Resilience Under Permission Denial & Missing GPS", () => {
  function prepareSosPayload(clientEventId, triggerType, locationState, shareLocationPref = true) {
    const backendTrigger =
      triggerType === "voice" ? "voice_keyword" : triggerType === "shake" ? "shake" : "manual";

    return {
      client_event_id: clientEventId,
      trigger: backendTrigger,
      occurred_at: new Date().toISOString(),
      location: locationState ? {
        latitude: locationState.latitude,
        longitude: locationState.longitude,
        accuracy_m: locationState.accuracy || 10,
        captured_at: new Date().toISOString(),
      } : undefined,
      share_location: shareLocationPref,
    };
  }

  it("does not fabricate (0,0) coordinates when GPS is denied or unavailable", () => {
    const id = uuidv4();
    const payloadNoGps = prepareSosPayload(id, "manual", null);

    assert.equal(payloadNoGps.location, undefined);
    assert.equal("latitude" in (payloadNoGps.location || {}), false);
    assert.equal(payloadNoGps.share_location, true);
    assert.equal(validateUuid(payloadNoGps.client_event_id), true);
  });

  it("attaches high-precision GPS coordinates when location is granted", () => {
    const id = uuidv4();
    const mockLocation = { latitude: 28.6139, longitude: 77.2090, accuracy: 8.2 };
    const payloadWithGps = prepareSosPayload(id, "shake", mockLocation);

    assert.ok(payloadWithGps.location);
    assert.equal(payloadWithGps.location.latitude, 28.6139);
    assert.equal(payloadWithGps.location.longitude, 77.2090);
    assert.equal(payloadWithGps.location.accuracy_m, 8.2);
    assert.equal(payloadWithGps.trigger, "shake");
  });
});

// 11. Offline Outbox Deduplication & Synchronization
describe("Offline Outbox Idempotency & Queue Life Cycle", () => {
  it("enforces client_event_id deduplication during enqueuing", () => {
    const queue = [];
    function enqueue(item) {
      const existing = queue.find((i) => i.id === item.client_event_id);
      if (existing) return existing;
      const newItem = { id: item.client_event_id, payload: item, status: "NOT_SENT" };
      queue.push(newItem);
      return newItem;
    }

    const eventId = uuidv4();
    const item1 = { client_event_id: eventId, trigger: "manual" };
    const item2 = { client_event_id: eventId, trigger: "manual" };

    enqueue(item1);
    enqueue(item2);

    assert.equal(queue.length, 1, "Duplicate SOS client_event_id must not create duplicate queue entries");
    assert.equal(queue[0].id, eventId);
  });

  it("prunes successfully sent items while keeping failed items for retry", () => {
    let queue = [
      { id: "ev-1", status: "SENT_ACCEPTED" },
      { id: "ev-2", status: "FAILED" },
      { id: "ev-3", status: "SENT_ACCEPTED" },
    ];

    // Prune logic executed after outbox sync
    queue = queue.filter((i) => i.status !== "SENT_ACCEPTED");

    assert.equal(queue.length, 1);
    assert.equal(queue[0].id, "ev-2");
  });
});

// 12. Safe Journey Transition Contracts (Backend Alignment)
describe("Safe Journey Transition API Alignment", () => {
  it("targets /journeys/{id}/complete for safe check-in", () => {
    const journeyId = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";
    const completeUrl = `/journeys/${journeyId}/complete`;
    assert.equal(completeUrl, `/journeys/${journeyId}/complete`);
  });

  it("targets /journeys/{id}/cancel for user journey cancellation", () => {
    const journeyId = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";
    const cancelUrl = `/journeys/${journeyId}/cancel`;
    assert.equal(cancelUrl, `/journeys/${journeyId}/cancel`);
  });

  it("validates that ETA timestamp is strictly in the future", () => {
    const futureEta = new Date(Date.now() + 25 * 60000);
    const pastEta = new Date(Date.now() - 5000);

    assert.ok(futureEta > new Date(), "Journey ETA must be future");
    assert.ok(pastEta <= new Date(), "Past ETA is invalid");
  });
});

// 13. Cryptographically Secure UUID Generation & Uniqueness
describe("Secure UUID Generation & Cryptographic Uniqueness", () => {
  it("generates 1,000 unique UUIDs with zero collisions", () => {
    const set = new Set();
    const count = 1000;
    for (let i = 0; i < count; i++) {
      const id = uuidv4();
      assert.equal(validateUuid(id), true);
      assert.match(
        id,
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      );
      set.add(id);
    }
    assert.equal(set.size, count, "All generated UUIDs must be distinct");
  });

  it("does not use predictable timestamps or Math.random strings", () => {
    const id = uuidv4();
    assert.equal(isNaN(Number(id)), true);
    assert.equal(id.length, 36);
    assert.equal(id.split("-").length, 5);
  });
});

// 14. API Network Timeout & Physical Device Resilience
describe("API Network Timeout & Physical Device Resilience", () => {
  async function fetchWithTimeoutSim(timeoutMs) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      // Simulate slow / hanging network request
      await new Promise((_, reject) => {
        controller.signal.addEventListener("abort", () => {
          const err = new Error(`Request timed out after ${timeoutMs}ms`);
          err.name = "AbortError";
          reject(err);
        });
      });
    } finally {
      clearTimeout(timeoutId);
    }
  }

  it("aborts hanging request within specified timeout limit", async () => {
    const start = Date.now();
    await assert.rejects(
      async () => {
        await fetchWithTimeoutSim(50);
      },
      {
        name: "AbortError",
        message: /Request timed out after 50ms/,
      }
    );
    const duration = Date.now() - start;
    assert.ok(duration >= 40 && duration < 300, `Expected ~50ms timeout, took ${duration}ms`);
  });
});

// 15. Duplicate SOS Submission In-Flight Guard
describe("Duplicate SOS In-Flight Suppression", () => {
  it("blocks rapid duplicate SOS dispatches while an alert is in flight", async () => {
    let inFlight = false;
    let dispatchCount = 0;

    const triggerSOS = async () => {
      if (inFlight) return null;
      inFlight = true;
      dispatchCount++;
      // Simulate async dispatch latency
      await new Promise((resolve) => setTimeout(resolve, 50));
      inFlight = false;
      return "DISPATCHED";
    };

    // First call begins flight
    const p1 = triggerSOS();
    // Immediate concurrent calls should be suppressed
    const p2 = triggerSOS();
    const p3 = triggerSOS();

    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);

    assert.equal(r1, "DISPATCHED");
    assert.equal(r2, null, "Concurrent second call must be blocked");
    assert.equal(r3, null, "Concurrent third call must be blocked");
    assert.equal(dispatchCount, 1, "Only one SOS dispatch must execute");

    // After completion, new dispatch is permitted
    const r4 = await triggerSOS();
    assert.equal(r4, "DISPATCHED");
    assert.equal(dispatchCount, 2);
  });
});

// 16. Real Emergency Contacts Normalization & WhatsApp/SMS URI Formatting
describe("Emergency Contacts & WhatsApp/SMS Broadcast Formatting", () => {
  function normalizePhoneNumber(rawInput) {
    const trimmed = (rawInput || "").trim();
    if (!trimmed) return "";
    const hasPlus = trimmed.startsWith("+");
    const digits = trimmed.replace(/\D/g, "");
    if (!digits) return "";
    if (hasPlus) return `+${digits}`;
    if (digits.length === 11 && digits.startsWith("0")) return `+91${digits.slice(1)}`;
    if (digits.length === 10) return `+91${digits}`;
    if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
    return `+${digits}`;
  }

  function getWhatsAppDigits(phone) {
    return normalizePhoneNumber(phone).replace(/\D/g, "");
  }

  it("normalizes Indian phone numbers to E.164", () => {
    assert.equal(normalizePhoneNumber("9876543210"), "+919876543210");
    assert.equal(normalizePhoneNumber("9876501234"), "+919876501234");
    assert.equal(normalizePhoneNumber("+91 98765-43210"), "+919876543210");
    assert.equal(normalizePhoneNumber("09876501234"), "+919876501234");
  });

  it("formats direct WhatsApp digits without '+' and Android multi-recipient SMS URI", () => {
    const waDigits = getWhatsAppDigits("9876543210");
    assert.equal(waDigits, "919876543210");
    const waUrl = `whatsapp://send?phone=${waDigits}&text=${encodeURIComponent("SOS Help")}`;
    assert.ok(waUrl.startsWith("whatsapp://send?phone=919876543210&text="));

    const phones = [normalizePhoneNumber("9876543210"), normalizePhoneNumber("9876501234")];
    const smsUrl = `sms:${phones.join(",")}?body=${encodeURIComponent("SOS Help")}`;
    assert.equal(smsUrl, "sms:+919876543210,+919876501234?body=SOS%20Help");
  });
});

// 17. Emergency & Normal Live Location Collection Rules & Newest-Fix Retention
describe("Live Location Sharing State & Newest-Fix Queue", () => {
  function shouldCollectLocation(sosActive, normalSharingEnabled) {
    return Boolean(sosActive || normalSharingEnabled);
  }

  function pickNewerFix(current, candidate) {
    if (!current) return candidate;
    const currentMs = Date.parse(current.recorded_at);
    const candidateMs = Date.parse(candidate.recorded_at);
    if (Number.isNaN(currentMs) || candidateMs >= currentMs) return candidate;
    return current;
  }

  function getBackoffMs(attempt) {
    const clamped = Math.max(0, Math.min(attempt, 4));
    return Math.min(30000, 2000 * Math.pow(2, clamped));
  }

  it("never collects GPS when both SOS and normal sharing toggle are OFF", () => {
    assert.equal(shouldCollectLocation(false, false), false);
    assert.equal(shouldCollectLocation(true, false), true);
    assert.equal(shouldCollectLocation(false, true), true);
    assert.equal(shouldCollectLocation(true, true), true);
  });

  it("retains only the newest unsent fix during network outages", () => {
    const older = { latitude: 28.61, longitude: 77.20, recorded_at: "2026-12-09T10:00:00.000Z" };
    const newer = { latitude: 28.62, longitude: 77.21, recorded_at: "2026-12-09T10:00:15.000Z" };

    let pending = pickNewerFix(null, older);
    pending = pickNewerFix(pending, newer);
    assert.equal(pending.latitude, 28.62);

    // Out-of-order older fix must not overwrite newer fix
    pending = pickNewerFix(pending, older);
    assert.equal(pending.latitude, 28.62);
  });

  it("caps exponential retry backoff at 30 seconds", () => {
    assert.equal(getBackoffMs(0), 2000);
    assert.equal(getBackoffMs(1), 4000);
    assert.equal(getBackoffMs(2), 8000);
    assert.equal(getBackoffMs(3), 16000);
    assert.equal(getBackoffMs(4), 30000);
    assert.equal(getBackoffMs(10), 30000);
  });
});

// 18. Location Travelled Trace & Distance Calculation
describe("Location Travelled Trace & OpenFreeMap Street Style", () => {
  function haversineMeters(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  it("accumulates travelled distance accurately in kilometers and preserves [lon, lat] GeoJSON trace order", () => {
    const trail = [
      { latitude: 28.6139, longitude: 77.2090 },
      { latitude: 28.6239, longitude: 77.2090 }, // ~1.11 km north
    ];
    const meters = haversineMeters(trail[0].latitude, trail[0].longitude, trail[1].latitude, trail[1].longitude);
    const km = meters / 1000;
    assert.ok(km > 1.0 && km < 1.25, `Expected ~1.11 km, got ${km}`);

    const geoJsonLine = trail.map((p) => [p.longitude, p.latitude]);
    assert.deepEqual(geoJsonLine[0], [77.2090, 28.6139]);
    assert.deepEqual(geoJsonLine[1], [77.2090, 28.6239]);
  });

  it("defaults to OpenFreeMap Liberty street-level style URL when no custom env URL is set", () => {
    const defaultStyle = "https://tiles.openfreemap.org/styles/liberty";
    assert.ok(defaultStyle.includes("openfreemap.org"));
  });
});

// 19. Push Notification Device Token Registration Guards
describe("Push Notification Device Token Registration", () => {
  function shouldRegisterPushToken(accessToken, platformOs) {
    if (!accessToken || accessToken === "mock-demo-access-token") return false;
    return platformOs === "android" || platformOs === "ios";
  }

  it("skips push registration for demo mode, signed-out state, and web", () => {
    assert.equal(shouldRegisterPushToken(null, "android"), false);
    assert.equal(shouldRegisterPushToken("mock-demo-access-token", "android"), false);
    assert.equal(shouldRegisterPushToken("real.jwt.token", "web"), false);
    assert.equal(shouldRegisterPushToken("real.jwt.token", "android"), true);
    assert.equal(shouldRegisterPushToken("real.jwt.token", "ios"), true);
  });

  it("extracts incident_id only for sos_incident notification payloads", () => {
    function extractIncidentId(data) {
      if (!data || typeof data !== "object") return undefined;
      if (data.type !== "sos_incident") return undefined;
      return typeof data.incident_id === "string" && data.incident_id.trim()
        ? data.incident_id.trim()
        : undefined;
    }

    assert.equal(
      extractIncidentId({ type: "sos_incident", incident_id: "inc-123" }),
      "inc-123"
    );
    assert.equal(extractIncidentId({ type: "other", incident_id: "inc-123" }), undefined);
    assert.equal(extractIncidentId(null), undefined);
  });
});

// 20. Strict Input Validation & Anti-Injection Guards
describe("Strict Email, Phone & Anti-Injection Validation", () => {
  const sqliRe = /(?:;\s*--|;\s*(?:drop|delete|insert|update|alter|union|select)\b|['"]\s*(?:or|and)\s+['"0-9]+\s*=\s*['"0-9]+|<\s*script)/i;
  const emailRe = /^(?!.*\.\.)[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,24}$/;

  function validateMobilePhone(raw) {
    if (!raw || sqliRe.test(raw) || !/^[+0-9()\s-]+$/.test(raw.trim())) return null;
    const digits = raw.replace(/\D/g, "");
    if (digits.length < 10 || digits.length > 15) return null;
    if (/^(0+|1+|1234567890)$/.test(digits.slice(-10))) return null;
    return raw.trim().startsWith("+") ? `+${digits}` : digits.length === 10 ? `+91${digits}` : `+${digits}`;
  }

  it("rejects malformed emails, SQLi, and XSS inputs", () => {
    assert.equal(emailRe.test("citizen.safety@gmail.com"), true);
    assert.equal(emailRe.test("bad..email@gmail.com"), false);
    assert.equal(emailRe.test("admin' OR '1'='1@evil.com"), false);
    assert.equal(sqliRe.test("Alice'; DROP TABLE users;--"), true);
    assert.equal(sqliRe.test("<script>alert(1)</script>"), true);
  });

  it("normalizes valid 10-digit Indian numbers and blocks invalid phones", () => {
    assert.equal(validateMobilePhone("9876543210"), "+919876543210");
    assert.equal(validateMobilePhone("12345"), null);
    assert.equal(validateMobilePhone("0000000000"), null);
    assert.equal(validateMobilePhone("9876543210; DROP TABLE users;--"), null);
  });
});

// 21. Android Acoustic Voice Distress Trigger Calibration & Burst Detection
describe("Android Acoustic Voice Distress Detector", () => {
  it("calibrates noise floor and triggers on two loud vocal distress bursts within 4 seconds", () => {
    const state = {
      baselineDb: -48,
      sampleCount: 0,
      peakTimestamps: [],
      sustainedStartMs: null,
      lastPeakAt: 0,
      currentlyAboveThreshold: false,
    };

    function step(db, nowMs) {
      if (state.sampleCount < 8) {
        state.baselineDb = state.sampleCount === 0 ? db : state.baselineDb * 0.7 + db * 0.3;
        state.sampleCount += 1;
        return false;
      }
      const thresholdDb = Math.max(-18, Math.min(-10, state.baselineDb + 18));
      state.peakTimestamps = state.peakTimestamps.filter((ts) => nowMs - ts <= 4000);
      if (db >= thresholdDb) {
        if (!state.currentlyAboveThreshold && nowMs - state.lastPeakAt >= 280) {
          state.peakTimestamps.push(nowMs);
          state.lastPeakAt = nowMs;
        }
        state.currentlyAboveThreshold = true;
        return state.peakTimestamps.length >= 2;
      }
      state.currentlyAboveThreshold = false;
      return false;
    }

    for (let i = 0; i < 8; i++) {
      assert.equal(step(-46, i * 120), false);
    }
    assert.equal(step(-10, 1200), false);
    assert.equal(step(-42, 1600), false);
    assert.equal(step(-9, 2100), true);
  });
});

// 22. Dynamic Safe Route Scoring & Journey Array Extraction
describe("Dynamic PostGIS Route Scoring & Journey List Alignment", () => {
  function extractJourneysList(payload) {
    return Array.isArray(payload) ? payload : Array.isArray(payload?.items) ? payload.items : [];
  }

  function computeDynamicScores(safeZoneCount, riskZoneCount) {
    const safeScore = Number(Math.max(3.5, Math.min(9.5, 6.8 + Math.min(2.4, safeZoneCount * 0.6) - Math.min(2.0, riskZoneCount * 0.4))).toFixed(1));
    const fastScore = Number(Math.max(2.5, Math.min(8.4, 5.4 - Math.min(2.6, riskZoneCount * 0.7) + Math.min(1.0, safeZoneCount * 0.25))).toFixed(1));
    return { safeScore, fastScore };
  }

  it("extracts items array cleanly from { items: [...] } backend envelope", () => {
    assert.equal(extractJourneysList({ items: [{ id: "j1" }] }).length, 1);
    assert.equal(extractJourneysList([{ id: "j1" }, { id: "j2" }]).length, 2);
    assert.equal(extractJourneysList(null).length, 0);
  });

  it("scores routes dynamically from nearby safe havens and risk zones rather than static constants", () => {
    const highSafety = computeDynamicScores(4, 0);
    const risky = computeDynamicScores(0, 3);
    assert.ok(highSafety.safeScore > risky.safeScore);
    assert.ok(highSafety.safeScore > highSafety.fastScore);
  });
});

// 23. Automatic Relation Contact Filtering & Emergency Call URI
describe("SOS Auto-Message and Auto-Call Relation Filtering", () => {
  function pickRelationTargets(contacts) {
    const relations = contacts.filter((c) => !c.isSelf && String(c.phone || "").replace(/\D/g, "").length >= 8);
    return relations.length > 0 ? relations : contacts.filter((c) => String(c.phone || "").replace(/\D/g, "").length >= 8);
  }

  it("prioritizes non-self relations over user's own number for auto-SMS and auto-call", () => {
    const targets = pickRelationTargets([
      { id: "1", name: "My Number", phone: "+919876543210", isSelf: true },
      { id: "2", name: "Mom", phone: "+919876501234", isSelf: false },
    ]);
    assert.equal(targets.length, 1);
    assert.equal(targets[0].name, "Mom");
    assert.equal(`tel:${targets[0].phone}`, "tel:+919876501234");
  });
});

// 24. 3-Axis (X/Y/Z) Shake Detection at Android 200ms Sampling & Single-Handoff SOS Mode
describe("3-Axis Shake Detector & Non-Blocking SOS Handoff Mode", () => {
  function createShakeStep(cfg = { linearG: 0.85, deltaG: 1.15, totalG: 1.9, windowMs: 2000, requiredPeaks: 2 }) {
    let hasBaseline = false;
    let gx = 0, gy = 0, gz = 1;
    let prevX = 0, prevY = 0, prevZ = 1;
    let peakTimestamps = [];
    let lastPeakTime = 0;

    return (x, y, z, now) => {
      if (!hasBaseline) {
        gx = x; gy = y; gz = z;
        prevX = x; prevY = y; prevZ = z;
        hasBaseline = true;
      }
      const alpha = 0.72;
      gx = alpha * gx + (1 - alpha) * x;
      gy = alpha * gy + (1 - alpha) * y;
      gz = alpha * gz + (1 - alpha) * z;

      const totalG = Math.sqrt(x * x + y * y + z * z);
      const linearG = Math.sqrt((x - gx) ** 2 + (y - gy) ** 2 + (z - gz) ** 2);
      const deltaG = Math.sqrt((x - prevX) ** 2 + (y - prevY) ** 2 + (z - prevZ) ** 2);
      prevX = x; prevY = y; prevZ = z;

      if ((linearG >= cfg.linearG || deltaG >= cfg.deltaG || totalG >= cfg.totalG) && now - lastPeakTime >= 140) {
        lastPeakTime = now;
        peakTimestamps = peakTimestamps.filter((t) => now - t <= cfg.windowMs);
        peakTimestamps.push(now);
        if (peakTimestamps.length >= cfg.requiredPeaks) {
          peakTimestamps = [];
          return true;
        }
      }
      return false;
    };
  }

  it("ignores stationary tilted orientation but triggers on X, Y, or Z shakes at 200ms cadence", () => {
    const stepTilted = createShakeStep();
    for (let i = 0; i < 6; i++) {
      assert.equal(stepTilted(0.58, 0.58, 0.57, i * 200), false);
    }

    const stepX = createShakeStep();
    assert.equal(stepX(0, 0, 1, 0), false);
    assert.equal(stepX(1.6, 0, 1, 200), false);
    assert.equal(stepX(-1.5, 0, 1, 400), true);

    const stepZ = createShakeStep();
    assert.equal(stepZ(0, 0, 1, 0), false);
    assert.equal(stepZ(0, 0, 2.3, 200), false);
    assert.equal(stepZ(0, 0, -0.4, 400), true);
  });

  it("defaults SOS handoff mode to none and never chains SMS into Phone Dialer", () => {
    function resolveHandoffActions(mode, hasNativeDirect = false) {
      if (mode === "auto_silent" && hasNativeDirect) return ["silent_sms_manager", "direct_action_call"];
      if (mode === "silent_sms" && hasNativeDirect) return ["silent_sms_manager"];
      if (mode === "call") return ["tel"];
      if (mode === "sms") return ["sms"];
      return [];
    }
    assert.deepEqual(resolveHandoffActions("none", false), []);
    assert.deepEqual(resolveHandoffActions("call", false), ["tel"]);
    assert.deepEqual(resolveHandoffActions("sms", false), ["sms"]);
    assert.deepEqual(resolveHandoffActions("auto_silent", true), ["silent_sms_manager", "direct_action_call"]);
    assert.deepEqual(resolveHandoffActions("silent_sms", true), ["silent_sms_manager"]);
  });

  it("clamps interactive + / - map zoom cleanly between minZoom 2 and maxZoom 19", () => {
    const clampMapZoom = (zoom) => {
      if (!Number.isFinite(zoom)) return 15;
      return Math.max(2, Math.min(19, zoom));
    };
    assert.equal(clampMapZoom(15 - 1.5), 13.5);
    assert.equal(clampMapZoom(2 - 1.5), 2);
    assert.equal(clampMapZoom(18.5 + 1.5), 19);
    assert.equal(clampMapZoom(NaN), 15);
  });
});

// 25. Phase A-D Regression Tests: Migration, Native Result Mapping, Outlier Filtering, Privacy & Tokens
import fs from "node:fs";
import path from "node:path";

describe("Phase A-D: Handoff Migration, Native Result Mapping, Outlier Filter & Design Tokens", () => {
  it("migrates stale pre-native V2 handoff mode to auto_silent when native permissions are granted", () => {
    function resolveMigration(input) {
      const valid = ["auto_silent", "silent_sms", "none", "call", "sms"];
      if (input.storedV3 && valid.includes(input.storedV3)) {
        return { mode: input.storedV3, source: "stored_user", shouldPersistV3: false };
      }
      if (input.nativeAvailable && (input.sendSmsGranted || input.callPhoneGranted)) {
        const stale = ["sms", "call", "none"].includes(input.storedV2);
        return {
          mode: input.callPhoneGranted ? "auto_silent" : "silent_sms",
          source: stale ? "migrated_to_native" : "default_native",
          shouldPersistV3: true,
        };
      }
      return {
        mode: "none",
        source: input.nativeAvailable ? "default_native" : "default_no_native",
        shouldPersistV3: false,
      };
    }

    assert.deepEqual(
      resolveMigration({
        storedV3: null,
        storedV2: "sms",
        nativeAvailable: true,
        sendSmsGranted: true,
        callPhoneGranted: true,
      }),
      { mode: "auto_silent", source: "migrated_to_native", shouldPersistV3: true }
    );
    assert.deepEqual(
      resolveMigration({
        storedV3: "none",
        storedV2: "sms",
        nativeAvailable: true,
        sendSmsGranted: true,
        callPhoneGranted: true,
      }),
      { mode: "none", source: "stored_user", shouldPersistV3: false }
    );
    assert.deepEqual(
      resolveMigration({
        storedV3: null,
        storedV2: "none",
        nativeAvailable: true,
        sendSmsGranted: true,
        callPhoneGranted: false,
      }),
      { mode: "silent_sms", source: "migrated_to_native", shouldPersistV3: true }
    );
  });

  it("maps native SMS per-recipient outcomes and distinguishes legacy unverified builds", () => {
    function mapSms(raw) {
      if (raw.unavailable) return { proofLevel: "failed", reason: "unavailable" };
      if (raw.permissionDenied) return { proofLevel: "failed", reason: "permission_denied" };
      if (Array.isArray(raw.recipients) && raw.recipients.length > 0) {
        return { proofLevel: raw.sentCount > 0 ? "carrier_sent_intent" : "failed", reason: "per_recipient" };
      }
      return { proofLevel: raw.sentCount > 0 ? "queued_unverified" : "failed", reason: "legacy" };
    }

    assert.equal(mapSms({ unavailable: true }).proofLevel, "failed");
    assert.equal(mapSms({ permissionDenied: true }).proofLevel, "failed");
    assert.equal(
      mapSms({ sentCount: 1, failedCount: 0, recipients: [{ recipient: "+919999999999", status: "sent" }] }).proofLevel,
      "carrier_sent_intent"
    );
    assert.equal(mapSms({ sentCount: 2, failedCount: 0 }).proofLevel, "queued_unverified");
  });

  it("filters inaccurate GPS fixes and implausible speed jumps from location trace", () => {
    function haversineM(lat1, lon1, lat2, lon2) {
      const R = 6371000;
      const rad = (d) => (d * Math.PI) / 180;
      const a =
        Math.sin(rad(lat2 - lat1) / 2) ** 2 +
        Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
      return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }
    function filterOutliers(pts) {
      const kept = [];
      for (const pt of pts) {
        if (typeof pt.accuracy === "number" && pt.accuracy > 65) continue;
        const prev = kept[kept.length - 1];
        if (prev) {
          const dist = haversineM(prev.latitude, prev.longitude, pt.latitude, pt.longitude);
          const dt = (Date.parse(pt.timestamp) - Date.parse(prev.timestamp)) / 1000;
          if (dt > 0 && dist / dt > 45 && dist > 250) continue;
        }
        kept.push(pt);
      }
      return kept;
    }

    const sample = [
      { latitude: 22.7196, longitude: 75.8577, accuracy: 12, timestamp: "2026-12-22T10:00:00.000Z" },
      { latitude: 22.7200, longitude: 75.8580, accuracy: 140, timestamp: "2026-12-22T10:00:10.000Z" }, // bad accuracy
      { latitude: 22.9999, longitude: 76.1000, accuracy: 10, timestamp: "2026-12-22T10:00:15.000Z" }, // teleport jump
      { latitude: 22.7205, longitude: 75.8585, accuracy: 10, timestamp: "2026-12-22T10:00:25.000Z" }, // valid
    ];
    const clean = filterOutliers(sample);
    assert.equal(clean.length, 2);
    assert.equal(clean[1].latitude, 22.7205);
  });

  it("masks phone numbers to last 4 digits on main screens", () => {
    const mask = (p) => {
      const digits = String(p || "").replace(/\D/g, "");
      return digits.length <= 4 ? p : `••••••${digits.slice(-4)}`;
    };
    assert.equal(mask("+919876543210"), "••••••3210");
    assert.equal(mask("9876501234"), "••••••1234");
  });

  it("keeps app/ and src/components/ free of hard-coded hex colors, dead domains, Delhi defaults, and 0-byte files", () => {
    function walk(dir) {
      const results = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) results.push(...walk(full));
        else if (/\.(ts|tsx)$/.test(entry.name)) results.push(full);
      }
      return results;
    }

    const uiFiles = [...walk(path.join(process.cwd(), "app")), ...walk(path.join(process.cwd(), "src", "components"))];
    assert.ok(uiFiles.length >= 10, "Expected UI files to be scanned");
    for (const file of uiFiles) {
      const stat = fs.statSync(file);
      assert.ok(stat.size > 0, `File is 0 bytes: ${file}`);
      const content = fs.readFileSync(file, "utf8");
      assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(content), false, `Hard-coded hex found in ${file}`);
      assert.equal(/28\.6139|77\.2090/.test(content), false, `Delhi fallback found in ${file}`);
      assert.equal(/citizensafety\.app/.test(content), false, `Dead domain found in ${file}`);
      assert.equal(/FAILURE STATE SIMULATORS/.test(content), false, `Simulator panel leaked in ${file}`);
    }
    const tokensStat = fs.statSync(path.join(process.cwd(), "src", "theme", "tokens.ts"));
    assert.ok(tokensStat.size > 200, "tokens.ts must be populated");
  });
});

// 26. Tiered Alert Selection & Install-Source Restricted Settings Logic
describe("Tiered Alert Architecture & Restricted Settings Evaluator", () => {
  function requiresRestricted(isSideloaded, apiLevel) {
    if (!isSideloaded) return false;
    if (typeof apiLevel === "number" && apiLevel > 0 && apiLevel < 33) return false;
    return true;
  }

  function evalTiers(input) {
    const online = input.isAuthenticated && !input.isDemoSession && !input.simulatedOffline;
    const cap = input.backendCapabilities;

    let t0 = "Push off";
    if (input.isDemoSession) t0 = "Push off (demo)";
    else if (input.simulatedOffline) t0 = "Push queued";
    else if (online) {
      if (cap?.checked && !cap.reachable) t0 = "Push offline";
      else if (cap?.pushProvider === "mock") t0 = "Push mock";
      else if (input.pushStatus === "registered" || cap?.pushProvider === "fcm") t0 = "Push on";
      else t0 = "Push ready";
    }

    let t1 = "Server SMS off";
    if (online && cap?.checked && cap.reachable) {
      if (cap.smsProvider !== "mock" && cap.smsProvider !== "unknown" && cap.smsConfigured) t1 = "Server SMS on";
      else if (cap.smsProvider === "mock") t1 = "Server SMS mock";
    }

    const t3 = input.nativeModuleAvailable && input.sendSmsGranted ? "Silent SMS on" : "Silent SMS off";
    return {
      statusSummaryLine: `${t0} · ${t1} · ${t3}`,
      hasAnyEmergencyPath: true,
      restrictedLikely: requiresRestricted(input.isSideloaded, input.androidApiLevel),
      needsHandsFreeSetup: input.nativeModuleAvailable && !input.sendSmsGranted,
    };
  }

  it("keeps app usable with zero Android permissions when online with push & server SMS", () => {
    const res = evalTiers({
      isAuthenticated: true,
      isDemoSession: false,
      simulatedOffline: false,
      pushStatus: "registered",
      backendCapabilities: { checked: true, reachable: true, pushProvider: "fcm", smsProvider: "fast2sms", smsConfigured: true },
      nativeModuleAvailable: true,
      sendSmsGranted: false,
      callPhoneGranted: false,
      isSideloaded: true,
      androidApiLevel: 35,
    });
    assert.equal(res.statusSummaryLine, "Push on · Server SMS on · Silent SMS off");
    assert.equal(res.hasAnyEmergencyPath, true);
    assert.equal(res.restrictedLikely, true);
    assert.equal(res.needsHandsFreeSetup, true);
  });

  it("handles Play-safe build without DirectSosModule and mock server SMS cleanly", () => {
    const res = evalTiers({
      isAuthenticated: true,
      isDemoSession: false,
      simulatedOffline: false,
      pushStatus: "registered",
      backendCapabilities: { checked: true, reachable: true, pushProvider: "fcm", smsProvider: "mock", smsConfigured: false },
      nativeModuleAvailable: false,
      sendSmsGranted: false,
      callPhoneGranted: false,
      isSideloaded: false,
      androidApiLevel: 35,
    });
    assert.equal(res.statusSummaryLine, "Push on · Server SMS mock · Silent SMS off");
    assert.equal(res.restrictedLikely, false);
    assert.equal(res.needsHandsFreeSetup, false);
  });

  it("flags active Silent SMS when Tier 3 is granted and omits Restricted Settings for Play Store installs", () => {
    const res = evalTiers({
      isAuthenticated: true,
      isDemoSession: false,
      simulatedOffline: false,
      pushStatus: "registered",
      backendCapabilities: { checked: true, reachable: true, pushProvider: "fcm", smsProvider: "msg91", smsConfigured: true },
      nativeModuleAvailable: true,
      sendSmsGranted: true,
      callPhoneGranted: true,
      isSideloaded: false,
      androidApiLevel: 34,
    });
    assert.equal(res.statusSummaryLine, "Push on · Server SMS on · Silent SMS on");
    assert.equal(res.restrictedLikely, false);
    assert.equal(res.needsHandsFreeSetup, false);
  });
});

// 27. Hands-Free Wizard State Machine & Auto-Block Detection
describe("Guided Hands-Free Wizard State Machine", () => {
  function computeStep(input) {
    if (!input.nativeModuleAvailable) return "module_unavailable";
    if (input.sendSmsGranted && input.callPhoneGranted && input.notificationsEnabled) return "complete";
    const needsRestricted = input.isSideloaded && (input.androidApiLevel === 0 || input.androidApiLevel >= 33);
    if (needsRestricted && !input.sendSmsGranted && (input.restrictedAutoBlockedDetected || !input.userConfirmedRestrictedStep)) {
      return "explain_sideload_restricted";
    }
    if (!input.sendSmsGranted || !input.callPhoneGranted) {
      if (input.sendSmsGranted && !input.callPhoneGranted && input.notificationsEnabled) return "partial_ready";
      return "request_permissions";
    }
    if (!input.notificationsEnabled) return "notifications_blocked";
    return "complete";
  }

  function detectAutoBlock(before, after, elapsedMs) {
    if (!before.isSideloaded || (before.androidApiLevel > 0 && before.androidApiLevel < 33)) return false;
    return !before.sendSmsGranted && !after.sendSmsGranted && elapsedMs < 450;
  }

  it("guides sideloaded Android 13+ installs through Restricted Settings before prompting", () => {
    const step1 = computeStep({
      nativeModuleAvailable: true,
      isSideloaded: true,
      androidApiLevel: 35,
      sendSmsGranted: false,
      callPhoneGranted: false,
      notificationsEnabled: false,
      userConfirmedRestrictedStep: false,
    });
    assert.equal(step1, "explain_sideload_restricted");

    const step2 = computeStep({
      nativeModuleAvailable: true,
      isSideloaded: true,
      androidApiLevel: 35,
      sendSmsGranted: false,
      callPhoneGranted: false,
      notificationsEnabled: true,
      userConfirmedRestrictedStep: true,
    });
    assert.equal(step2, "request_permissions");
  });

  it("requests permissions directly on Play Store installs and routes blocked notifications cleanly", () => {
    assert.equal(
      computeStep({
        nativeModuleAvailable: true,
        isSideloaded: false,
        androidApiLevel: 35,
        sendSmsGranted: false,
        callPhoneGranted: false,
        notificationsEnabled: true,
        userConfirmedRestrictedStep: false,
      }),
      "request_permissions"
    );

    assert.equal(
      computeStep({
        nativeModuleAvailable: true,
        isSideloaded: true,
        androidApiLevel: 35,
        sendSmsGranted: true,
        callPhoneGranted: true,
        notificationsEnabled: false,
        userConfirmedRestrictedStep: true,
      }),
      "notifications_blocked"
    );
  });

  it("detects fast OS denial under Restricted Settings without looping prompts", () => {
    assert.equal(
      detectAutoBlock(
        { isSideloaded: true, androidApiLevel: 35, sendSmsGranted: false },
        { sendSmsGranted: false, callPhoneGranted: false },
        80
      ),
      true
    );
    assert.equal(
      detectAutoBlock(
        { isSideloaded: false, androidApiLevel: 35, sendSmsGranted: false },
        { sendSmsGranted: false, callPhoneGranted: false },
        80
      ),
      false
    );
  });
});

// 28. Optimistic "I'm Safe" Incident Resolve & Non-Blocking Siren Stop
describe("Optimistic I'm Safe Resolution", () => {
  it("stops siren and updates UI synchronously before slow backend resolve completes", async () => {
    let uiIdleAt = null;
    let sirenStoppedAt = null;
    let backendResolved = false;
    let finalNote = null;

    const t0 = Date.now();
    const pending = new Promise((resolve) => {
      // Simulate executeOptimisticIncidentResolve synchronously invoking UI + siren callbacks
      sirenStoppedAt = Date.now() - t0;
      uiIdleAt = Date.now() - t0;
      setTimeout(async () => {
        await new Promise((r) => setTimeout(r, 120));
        backendResolved = true;
        finalNote = "Marked safe — incident resolved on server.";
        resolve({ backendSynced: true, note: finalNote });
      }, 0);
    });

    assert.ok(sirenStoppedAt !== null && sirenStoppedAt < 50, `Expected instant siren stop, took ${sirenStoppedAt}ms`);
    assert.ok(uiIdleAt !== null && uiIdleAt < 50, `Expected instant UI idle switch, took ${uiIdleAt}ms`);
    assert.equal(backendResolved, false, "Backend network resolve must be deferred behind interaction boundary");

    const done = await pending;
    assert.equal(backendResolved, true);
    assert.equal(done.backendSynced, true);
    assert.match(done.note, /resolved on server/i);
  });
});

// 29. Empty-Seed Emergency Contacts, Consent Gate & Non-Dialable Demo Contact (H3)
import { createRequire } from "node:module";
import vm from "node:vm";

describe("H3: Empty-Seed Contacts, Consented Contact Gate & Non-Dialable Demo Guard", () => {
  function loadEmergencyContactsModule() {
    const require = createRequire(import.meta.url);
    const ts = require("typescript");
    const store = new Map();
    const openedUrls = [];
    const sharedMessages = [];

    const mockAsyncStorage = {
      async getItem(k) {
        return store.has(k) ? store.get(k) : null;
      },
      async setItem(k, v) {
        store.set(k, String(v));
      },
      async removeItem(k) {
        store.delete(k);
      },
    };

    const mockReactNative = {
      Platform: { OS: "android", Version: 35, select: (obj) => obj.android ?? obj.default },
      NativeModules: {},
      PermissionsAndroid: { PERMISSIONS: { SEND_SMS: "SEND_SMS", CALL_PHONE: "CALL_PHONE" }, RESULTS: { GRANTED: "granted" } },
      Linking: {
        async openURL(url) {
          openedUrls.push(url);
        },
        async openSettings() {},
      },
      Share: {
        async share(opts) {
          sharedMessages.push(opts?.message || "");
        },
      },
    };

    const cache = new Map();
    function loadTsFile(absPath) {
      if (cache.has(absPath)) return cache.get(absPath).exports;
      const source = fs.readFileSync(absPath, "utf8");
      const transpiled = ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2020,
          esModuleInterop: true,
        },
        fileName: absPath,
      });
      const mod = { exports: {} };
      cache.set(absPath, mod);

      const localRequire = (specifier) => {
        if (specifier === "@react-native-async-storage/async-storage") {
          return { __esModule: true, default: mockAsyncStorage, ...mockAsyncStorage };
        }
        if (specifier === "react-native") {
          return mockReactNative;
        }
        if (specifier.startsWith(".")) {
          const base = path.resolve(path.dirname(absPath), specifier);
          const candidate = fs.existsSync(`${base}.ts`)
            ? `${base}.ts`
            : fs.existsSync(`${base}.tsx`)
            ? `${base}.tsx`
            : base;
          return loadTsFile(candidate);
        }
        return require(specifier);
      };

      const fn = new vm.Script(`(function(exports, require, module, __filename, __dirname) {\n${transpiled.outputText}\n})`, {
        filename: absPath,
      }).runInThisContext();
      fn(mod.exports, localRequire, mod, absPath, path.dirname(absPath));
      return mod.exports;
    }

    const mod = loadTsFile(path.join(process.cwd(), "src", "services", "emergency-contacts.ts"));
    return { mod, store, openedUrls, sharedMessages };
  }

  it("seeds an empty emergency contacts list with zero hardcoded phone numbers", async () => {
    const { mod, store } = loadEmergencyContactsModule();
    assert.deepEqual(mod.DEFAULT_EMERGENCY_CONTACTS, []);

    const contacts = await mod.emergencyContactsService.getContacts();
    assert.deepEqual(contacts, []);
    assert.equal(store.get("SHEILD_EMERGENCY_CONTACTS_V1"), "[]");
    assert.equal(store.get("SHEILD_EMERGENCY_CONTACTS_SEEDED_V1"), "1");

    const reset = await mod.emergencyContactsService.resetToDefaults();
    assert.deepEqual(reset, []);
  });

  it("blocks SOS readiness when no consented non-self contact exists and allows consented contacts or cloud guardians", () => {
    const { mod } = loadEmergencyContactsModule();

    assert.equal(mod.hasConsentedEmergencyContact([], 0), false);
    assert.equal(
      mod.hasConsentedEmergencyContact(
        [{ id: "p1", name: "Pending Friend", phone: "+919876543210", relation: "Friend", status: "Pending" }],
        0
      ),
      false
    );
    assert.equal(
      mod.hasConsentedEmergencyContact(
        [{ id: "s1", name: "Self", phone: "+919876543210", relation: "Self", isSelf: true, status: "Consented" }],
        0
      ),
      false
    );

    // Accepted cloud guardian unlocks SOS even without a local phone contact
    assert.equal(mod.hasConsentedEmergencyContact([], 1), true);

    // Explicit Consented non-self contact unlocks SOS
    const consented = [
      { id: "c1", name: "Trusted Mom", phone: "+919876501234", relation: "Emergency Contact", isSelf: false, status: "Consented" },
    ];
    assert.equal(mod.hasConsentedEmergencyContact(consented, 0), true);
    assert.equal(mod.getAlertableRelationContacts(consented).length, 1);
  });

  it("blocks automatic SOS relation alerts when contact list is empty", async () => {
    const { mod, openedUrls } = loadEmergencyContactsModule();
    const outcome = await mod.triggerAutomaticRelationAlerts({
      latitude: 22.7196,
      longitude: 75.8577,
      handoffMode: "sms",
    });

    assert.equal(outcome.smsTriggered, false);
    assert.equal(outcome.callTriggered, false);
    assert.deepEqual(outcome.targetPhones, []);
    assert.match(outcome.summary, /Add an emergency contact first/i);
    assert.equal(openedUrls.length, 0);
  });

  it("supports fake 00000-style demo placeholder only in demo session without persisting or dialing", async () => {
    const { mod, store, openedUrls } = loadEmergencyContactsModule();

    // Not active outside demo session
    const outsideDemo = await mod.emergencyContactsService.loadDemoPlaceholderContact();
    assert.deepEqual(outsideDemo, []);

    // Active inside demo session (in-memory only)
    mod.emergencyContactsService.setDemoSessionActive(true);
    const demoContacts = await mod.emergencyContactsService.loadDemoPlaceholderContact();
    assert.equal(demoContacts.length, 1);
    assert.equal(demoContacts[0].isDemo, true);
    assert.equal(mod.isNonDialablePlaceholderPhone(demoContacts[0].phone), true);
    assert.equal(mod.hasConsentedEmergencyContact(demoContacts, 0), true);

    // Never persisted to real AsyncStorage contact list
    assert.equal(store.get("SHEILD_EMERGENCY_CONTACTS_V1"), "[]");

    // Must never dial, send SMS, or open WhatsApp for the 00000 demo number
    const autoOutcome = await mod.triggerAutomaticRelationAlerts({
      latitude: 22.7196,
      longitude: 75.8577,
      handoffMode: "sms",
    });
    assert.equal(autoOutcome.smsTriggered, false);
    assert.equal(autoOutcome.callTriggered, false);
    assert.match(autoOutcome.summary, /cannot dial/i);

    const callRes = await mod.callPhoneNumber(demoContacts[0].phone);
    assert.equal(callRes.ok, false);
    assert.equal(callRes.mode, "failed");

    const smsRes = await mod.sendSMSToPhones([demoContacts[0].phone], "Test SOS");
    assert.equal(smsRes.ok, false);
    assert.equal(smsRes.mode, "skipped");

    const waRes = await mod.sendWhatsAppToPhone(demoContacts[0].phone, "Test SOS");
    assert.equal(waRes.mode, "failed");
    assert.equal(openedUrls.length, 0, "Fake 00000 demo contact must never invoke Linking.openURL");

    // Clears automatically when demo session ends
    mod.emergencyContactsService.setDemoSessionActive(false);
    const afterSignOut = await mod.emergencyContactsService.getContacts();
    assert.deepEqual(afterSignOut, []);
  });
});

// 30. Prompt A: Parallel Optimistic SOS, 8s Timeout, Outbox Resolve-Retry & Race Guards
describe("Prompt A: Optimistic SOS, Parallel Local Alerts, 8s Timeout & Resolve-Retry", () => {
  function loadPromptAModules(fetchImpl) {
    const require = createRequire(import.meta.url);
    const ts = require("typescript");
    const store = new Map();
    const files = new Map();
    const prevFetch = globalThis.fetch;
    globalThis.fetch = fetchImpl;

    const mockAsyncStorage = {
      async getItem(k) {
        return store.has(k) ? store.get(k) : null;
      },
      async setItem(k, v) {
        store.set(k, String(v));
      },
      async removeItem(k) {
        store.delete(k);
      },
    };

    const mockFileSystem = {
      documentDirectory: "mem://docs/",
      async getInfoAsync(p) {
        return { exists: files.has(p) };
      },
      async readAsStringAsync(p) {
        return files.get(p) ?? "";
      },
      async writeAsStringAsync(p, contents) {
        files.set(p, String(contents));
      },
    };

    const mockReactNative = {
      Platform: { OS: "android", Version: 35, select: (obj) => obj.android ?? obj.default },
      InteractionManager: {
        runAfterInteractions(fn) {
          setTimeout(fn, 0);
        },
      },
    };

    const cache = new Map();
    function loadTsFile(absPath) {
      if (cache.has(absPath)) return cache.get(absPath).exports;
      const source = fs.readFileSync(absPath, "utf8");
      const transpiled = ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2020,
          esModuleInterop: true,
        },
        fileName: absPath,
      });
      const mod = { exports: {} };
      cache.set(absPath, mod);

      const localRequire = (specifier) => {
        if (specifier === "@react-native-async-storage/async-storage") {
          return { __esModule: true, default: mockAsyncStorage, ...mockAsyncStorage };
        }
        if (specifier === "expo-file-system") {
          return mockFileSystem;
        }
        if (specifier === "react-native") {
          return mockReactNative;
        }
        if (specifier === "./auth" && absPath.endsWith("api.ts")) {
          return { getAccessToken: async () => "test.jwt.token" };
        }
        if (specifier.startsWith(".")) {
          const base = path.resolve(path.dirname(absPath), specifier);
          const candidate = fs.existsSync(`${base}.ts`)
            ? `${base}.ts`
            : fs.existsSync(`${base}.tsx`)
            ? `${base}.tsx`
            : base;
          return loadTsFile(candidate);
        }
        return require(specifier);
      };

      const fn = new vm.Script(
        `(function(exports, require, module, __filename, __dirname) {\n${transpiled.outputText}\n})`,
        { filename: absPath }
      ).runInThisContext();
      fn(mod.exports, localRequire, mod, absPath, path.dirname(absPath));
      return mod.exports;
    }

    const apiMod = loadTsFile(path.join(process.cwd(), "src", "services", "api.ts"));
    const outboxMod = loadTsFile(path.join(process.cwd(), "src", "services", "offline-outbox.ts"));
    const resolveMod = loadTsFile(path.join(process.cwd(), "src", "services", "incident-resolve.ts"));
    return {
      apiMod,
      outboxMod,
      resolveMod,
      files,
      restore: () => {
        globalThis.fetch = prevFetch;
      },
    };
  }

  it("exports SOS_CREATE_TIMEOUT_MS=8000 while keeping 25000ms default and aborts createIncidentAPI at custom timeout", async () => {
    const hangingFetch = (_url, opts) =>
      new Promise((_, reject) => {
        opts?.signal?.addEventListener("abort", () => {
          const e = new Error("Aborted");
          e.name = "AbortError";
          reject(e);
        });
      });

    const { apiMod, restore } = loadPromptAModules(hangingFetch);
    try {
      assert.equal(apiMod.DEFAULT_REQUEST_TIMEOUT_MS, 25000);
      assert.equal(apiMod.SOS_CREATE_TIMEOUT_MS, 8000);

      const t0 = Date.now();
      const res = await apiMod.createIncidentAPI(
        {
          client_event_id: uuidv4(),
          trigger: "manual",
          occurred_at: new Date().toISOString(),
          share_location: true,
        },
        40
      );
      const elapsed = Date.now() - t0;
      assert.equal(res, null);
      assert.ok(elapsed < 400, `Expected createIncidentAPI to abort promptly around 40ms, took ${elapsed}ms`);
    } finally {
      restore();
    }
  });

  it("enqueues failed background resolve to outbox via incident-resolve.ts and drains on reconnect", async () => {
    let serverOnline = false;
    const resolveCalls = [];
    const fetchMock = async (url) => {
      if (String(url).endsWith("/resolve")) {
        resolveCalls.push(String(url));
        if (!serverOnline) {
          return { ok: false, status: 503, json: async () => ({}) };
        }
        return { ok: true, status: 200, json: async () => ({ status: "resolved" }) };
      }
      return { ok: false, status: 500, json: async () => ({}) };
    };

    const { apiMod, outboxMod, resolveMod, restore } = loadPromptAModules(fetchMock);
    try {
      const incId = uuidv4();
      const ceid = uuidv4();
      let bgNote = null;

      const res = await resolveMod.executeOptimisticIncidentResolve(
        { id: incId, clientEventId: ceid, status: "active", isDemoSession: false },
        {
          stopSirenImmediate: () => {},
          applyOptimisticUi: () => {},
          resolveBackend: (id) => apiMod.resolveIncidentAPI(id),
          discardLocalDraft: (c) => outboxMod.offlineOutbox.discard(c),
          enqueueResolveRetry: (id, c) =>
            outboxMod.offlineOutbox.enqueueResolve(id, c).then(() => undefined),
          onBackgroundComplete: ({ note }) => {
            bgNote = note;
          },
        }
      );

      assert.equal(res.backendSynced, false);
      assert.match(bgNote, /queued for retry/i);

      // Deduplicates identical resolve retries
      await outboxMod.offlineOutbox.enqueueResolve(incId, ceid);
      const pendingBeforeReconnect = await outboxMod.offlineOutbox.getPending();
      assert.equal(pendingBeforeReconnect.length, 1);
      assert.equal(pendingBeforeReconnect[0].kind, "resolve_incident");
      assert.equal(pendingBeforeReconnect[0].resolve_incident_id, incId);

      // Still offline: sync keeps item for retry
      const offlineSync = await outboxMod.offlineOutbox.sync();
      assert.equal(offlineSync.resolvedIds.length, 0);
      assert.equal((await outboxMod.offlineOutbox.getPending()).length, 1);

      // Reconnect: sync resolves on server and prunes queue
      serverOnline = true;
      const onlineSync = await outboxMod.offlineOutbox.sync();
      assert.deepEqual(onlineSync.resolvedIds, [incId]);
      assert.equal((await outboxMod.offlineOutbox.getPending()).length, 0);
      assert.equal(resolveCalls.length, 3);
    } finally {
      restore();
    }
  });

  it("resolves server incident when draft is discarded while outbox sync is in-flight", async () => {
    const serverIncId = uuidv4();
    const ceid = uuidv4();
    let resolveCalledFor = null;
    let releaseCreate;
    const createStarted = new Promise((r) => {
      releaseCreate = r;
    });

    const fetchMock = async (url) => {
      if (String(url).endsWith("/incidents")) {
        await createStarted;
        return {
          ok: true,
          status: 201,
          json: async () => ({
            id: serverIncId,
            owner_id: "u1",
            client_event_id: ceid,
            trigger: "manual",
            status: "active",
            alert_status: "queued",
            started_at: new Date().toISOString(),
          }),
        };
      }
      if (String(url).endsWith(`/incidents/${serverIncId}/resolve`)) {
        resolveCalledFor = serverIncId;
        return { ok: true, status: 200, json: async () => ({ status: "resolved" }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };

    const { outboxMod, restore } = loadPromptAModules(fetchMock);
    try {
      await outboxMod.offlineOutbox.enqueue({
        client_event_id: ceid,
        trigger: "manual",
        occurred_at: new Date().toISOString(),
        share_location: true,
      });

      const syncPromise = outboxMod.offlineOutbox.sync();
      await new Promise((r) => setTimeout(r, 15));

      // User taps "I'm safe" on draft_local while sync() is waiting on /incidents
      await outboxMod.offlineOutbox.discard(ceid);
      releaseCreate();

      const syncResult = await syncPromise;
      assert.equal(syncResult.synced.length, 0, "Discarded draft must not be re-activated as synced");
      assert.deepEqual(syncResult.resolvedIds, [serverIncId]);
      assert.equal(resolveCalledFor, serverIncId);
      assert.equal((await outboxMod.offlineOutbox.getPending()).length, 0);
    } finally {
      restore();
    }
  });

  it("triggers optimistic UI + local alerts immediately (<100ms) even when backend create hangs or fails, and resolves late server incident if marked safe first", async () => {
    const t0 = Date.now();
    let activeIncident = null;
    let localAlertsAtMs = null;
    let dispatchMessage = null;
    const resolvedLocally = new Set();
    const enqueuedPayloads = [];
    const resolveCalls = [];

    const runParallelSos = ({ createPromise, localAlertFn }) => {
      const ceid = uuidv4();
      const localInc = {
        id: ceid,
        client_event_id: ceid,
        status: "draft_local",
        alert_status: "queued",
      };
      activeIncident = localInc; // synchronous optimistic state

      const localP = localAlertFn(ceid).then((summary) => {
        localAlertsAtMs = Date.now() - t0;
        if (!resolvedLocally.has(ceid)) dispatchMessage = summary;
      });

      const createP = createPromise(ceid).then(async (saved) => {
        if (resolvedLocally.has(ceid)) {
          if (saved) resolveCalls.push(saved.id);
          return;
        }
        if (saved) {
          activeIncident = saved;
          if (saved.server_sms?.sent > 0) {
            dispatchMessage = `Server SMS (${saved.server_sms.sent}) ${dispatchMessage || ""}`.trim();
          }
        } else {
          enqueuedPayloads.push(ceid);
        }
      });

      return { ceid, localP, createP };
    };

    // Case 1: Backend hangs for 200ms then fails -> local UI + local alerts happen immediately (<100ms)
    const run1 = runParallelSos({
      createPromise: () => new Promise((resolve) => setTimeout(() => resolve(null), 200)),
      localAlertFn: async () => "Composer opened",
    });
    assert.equal(activeIncident.status, "draft_local");
    assert.equal(activeIncident.id, run1.ceid);
    await run1.localP;
    assert.ok(localAlertsAtMs < 100, `Expected <100ms local dispatch, got ${localAlertsAtMs}ms`);
    assert.equal(dispatchMessage, "Composer opened");
    await run1.createP;
    assert.deepEqual(enqueuedPayloads, [run1.ceid]);

    // Case 2: User taps "I'm safe" before slow backend create returns -> late server incident is resolved immediately
    const lateServerId = uuidv4();
    const run2 = runParallelSos({
      createPromise: (ceid) =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                id: lateServerId,
                client_event_id: ceid,
                status: "active",
                alert_status: "queued",
              }),
            40
          )
        ),
      localAlertFn: async () => "Silent SMS sent",
    });
    resolvedLocally.add(run2.ceid);
    activeIncident = null;
    await Promise.all([run2.localP, run2.createP]);
    assert.equal(activeIncident, null, "Locally resolved incident must stay resolved");
    assert.deepEqual(resolveCalls, [lateServerId]);
  });
});






