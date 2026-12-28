import { STORAGE_KEY, LEGACY_JOURNEY_STORAGE_KEY } from "./helpers.js";
import { createBlankFlow } from "./storage-export.js";

/**
 * Migrate a legacy API Journey (apiStep nodes) into a native Postman Flow.
 */
function migrateJourneyToFlow(journey) {
  if (!journey || typeof journey !== "object") return createBlankFlow("Migrated Flow");
  const rawNodes = Array.isArray(journey.nodes) ? journey.nodes : [];
  const rawEdges = Array.isArray(journey.edges) ? journey.edges : [];

  // Already a flow?
  if (rawNodes.some((n) => n.type === "start" || n.type === "httpRequest" || n.type === "evaluate")) {
    return journey;
  }

  const startInputs = Object.entries(journey.variables || {}).map(([key, value], idx) => ({
    id: `inp-${idx}-${key}`,
    key,
    value: String(value ?? ""),
  }));

  const startId = `start-${journey.id || Date.now()}`;
  const minX = rawNodes.reduce((acc, n) => Math.min(acc, n.position?.x ?? 40), 40);
  const firstY = rawNodes[0]?.position?.y ?? 140;

  const nodes = [
    {
      id: startId,
      type: "start",
      position: { x: minX - 280, y: firstY },
      data: {
        name: "Start",
        trigger: "manual",
        inputs: startInputs,
      },
    },
    ...rawNodes.map((n) => ({
      id: n.id,
      type: "httpRequest",
      position: { x: n.position?.x ?? 0, y: n.position?.y ?? 0 },
      data: {
        name: n.data?.name || "HTTP Request",
        method: String(n.data?.method || "GET").toUpperCase(),
        url: String(n.data?.url || ""),
        headers: Array.isArray(n.data?.headers) ? n.data.headers : [],
        body: n.data?.body || "",
        variables: [],
        environment: "Global (None)",
        parseResponse: "auto",
        allowEnvUpdates: true,
        ignoreTestFailures: true,
        settingsOpen: false,
        extractions: Array.isArray(n.data?.extractions) ? n.data.extractions : [],
        assertions: Array.isArray(n.data?.assertions) ? n.data.assertions : [],
      },
    })),
  ];

  const incomingSet = new Set(rawEdges.map((e) => e.target));
  const rootSteps = rawNodes.filter((n) => !incomingSet.has(n.id));

  const edges = [
    ...rootSteps.map((root, idx) => ({
      id: `e-start-${root.id}-${idx}`,
      source: startId,
      sourceHandle: "out",
      target: root.id,
      targetHandle: "send",
    })),
    ...rawEdges.map((e) => ({
      id: e.id || `e-${e.source}-${e.target}`,
      source: e.source,
      sourceHandle: "success",
      target: e.target,
      targetHandle: "send",
    })),
  ];

  return {
    id: journey.id ? `flow-${journey.id}` : `flow-migrated-${Date.now()}`,
    name: journey.name || "Migrated Flow",
    description: journey.description || "Migrated from API Journey",
    variables: { ...(journey.variables || {}) },
    nodes,
    edges,
    migratedFromJourneyId: journey.id || null,
  };
}

function loadFlows(storage = typeof localStorage !== "undefined" ? localStorage : null) {
  if (!storage) return [];
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
    // Auto-migrate legacy API Journeys if present
    const legacyRaw = storage.getItem(LEGACY_JOURNEY_STORAGE_KEY);
    if (legacyRaw) {
      const legacyList = JSON.parse(legacyRaw);
      if (Array.isArray(legacyList) && legacyList.length > 0) {
        const migrated = legacyList.map(migrateJourneyToFlow);
        saveFlows(migrated, storage);
        return migrated;
      }
    }
  } catch (_) {}
  return [];
}

function saveFlows(flows, storage = typeof localStorage !== "undefined" ? localStorage : null) {
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(Array.isArray(flows) ? flows : []));
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * Export HTTP Request blocks from a Flow into a LocalStore collection or Postman v2.1 Collection.
 */
function buildLocalCollectionFromFlow(flow) {
  const reqNodes = (flow?.nodes || []).filter((n) => n.type === "httpRequest");
  const varsObj = { ...(flow?.variables || {}) };
  const startNode = (flow?.nodes || []).find((n) => n.type === "start");
  if (startNode && Array.isArray(startNode.data?.inputs)) {
    for (const inp of startNode.data.inputs) {
      if (inp?.key) varsObj[inp.key] = String(inp.value ?? "");
    }
  }
  const variables = Object.entries(varsObj).map(([key, value]) => ({
    key,
    value: String(value ?? ""),
    enabled: true,
  }));

  const items = reqNodes.map((node, idx) => {
    const data = node.data || {};
    const headers = Array.isArray(data.headers)
      ? data.headers.filter((h) => h && h.key).map((h) => ({ key: h.key, value: String(h.value ?? ""), enabled: h.enabled !== false }))
      : [];
    const body = data.body ? { type: "json", content: String(data.body) } : null;
    return {
      id: `local-req-flow-${idx + 1}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: data.name || `Request ${idx + 1}`,
      $kind: "http-request",
      isLocal: true,
      method: String(data.method || "GET").toUpperCase(),
      url: String(data.url || ""),
      headers,
      queryParams: [],
      body,
      auth: null,
      description: `Exported from Postman Flow "${flow?.name || "Untitled Flow"}"`,
      scripts: {
        beforeRequest: data.preRequestScript || "",
        afterResponse: data.postResponseScript || "",
      },
    };
  });

  return {
    id: `local-col-flow-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: flow?.name || "Flow Collection",
    $kind: "collection",
    isLocal: true,
    description: flow?.description || `Exported from Flow (${items.length} requests)`,
    variables,
    items,
  };
}

function buildPostmanV21CollectionFromFlow(flow) {
  const localCol = buildLocalCollectionFromFlow(flow);
  return {
    info: {
      _postman_id: `flow-${Date.now()}`,
      name: localCol.name,
      description: localCol.description,
      schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
    },
    variable: localCol.variables.map((v) => ({ key: v.key, value: v.value, type: "string" })),
    item: localCol.items.map((item) => {
      const req = {
        method: item.method,
        header: (item.headers || []).map((h) => ({
          key: h.key,
          value: h.value,
          disabled: h.enabled === false,
        })),
        url: { raw: item.url },
        description: item.description || "",
      };
      if (item.body && item.body.content) {
        req.body = {
          mode: "raw",
          raw: item.body.content,
          options: { raw: { language: "json" } },
        };
      }
      const events = [];
      if (item.scripts?.afterResponse) {
        events.push({
          listen: "test",
          script: { type: "text/javascript", exec: item.scripts.afterResponse.split("\n") },
        });
      }
      return { name: item.name, event: events, request: req, response: [] };
    }),
  };
}

export { migrateJourneyToFlow, loadFlows, saveFlows, buildLocalCollectionFromFlow, buildPostmanV21CollectionFromFlow };
