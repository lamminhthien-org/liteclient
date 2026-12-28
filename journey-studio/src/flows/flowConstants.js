export const BLOCK_CATALOG = [
  {
    category: "Triggers",
    items: [
      {
        type: "start",
        icon: "↦",
        label: "Start",
        desc: "Trigger and seed inputs for the flow",
        defaultData: { name: "Start", trigger: "manual", inputs: [] },
      },
    ],
  },
  {
    category: "Requests",
    items: [
      {
        type: "httpRequest",
        icon: "HTTP",
        label: "HTTP Request",
        desc: "Send an HTTP request and route Success / Fail",
        defaultData: {
          name: "Send HTTP Request",
          method: "GET",
          url: "https://postman-echo.com/get",
          headers: [],
          body: "",
          variables: [],
          environment: "Global (None)",
          parseResponse: "auto",
          allowEnvUpdates: true,
          ignoreTestFailures: true,
          settingsOpen: false,
          extractions: [],
        },
      },
    ],
  },
  {
    category: "Logic & Code",
    items: [
      {
        type: "evaluate",
        icon: "</>",
        label: "Evaluate",
        desc: "Run TS/JS with pm.test & pm.expect or FQL expressions",
        defaultData: {
          name: "Evaluate",
          language: "ts",
          inputs: [{ id: "in1", name: "request", path: "" }],
          code: 'pm.test("Status code is 200", function () {\n  pm.expect(request.http.status).to.equal(200);\n});',
        },
      },
      {
        type: "condition",
        icon: "⑂",
        label: "If",
        desc: "Branch flow based on a condition",
        defaultData: {
          name: "If",
          mode: "expression",
          expression: "value?.http?.status === 200",
        },
      },
      {
        type: "variable",
        icon: "x=",
        label: "Create Variable",
        desc: "Set or extract a variable (exact or random array item)",
        defaultData: {
          name: "Create Variable",
          variableName: "myVar",
          sourceMode: "extract",
          extractMode: "exact",
          path: "",
          arrayPath: "",
          itemPath: "",
          value: "",
        },
      },
      {
        type: "delay",
        icon: "⏱",
        label: "Delay",
        desc: "Pause execution for a number of milliseconds",
        defaultData: { name: "Delay", delayMs: 500 },
      },
    ],
  },
  {
    category: "Output",
    items: [
      {
        type: "display",
        icon: "</>",
        label: "Display",
        desc: "Visualize test results, JSON, and inspect Input/Output",
        defaultData: { name: "Display", displayType: "auto", inspectorPinned: true },
      },
      {
        type: "log",
        icon: "▤",
        label: "Log",
        desc: "Write incoming payload to the Flow Console",
        defaultData: { name: "Log", label: "Log" },
      },
    ],
  },
];

export function flattenWorkspaceRequests(collections = []) {
  const out = [];
  function walk(items, colName) {
    for (const item of items || []) {
      if (item.items && item.items.length > 0 && item.$kind !== "http-request") {
        walk(item.items, colName);
      } else if (item.method || item.url || item.$kind === "http-request") {
        out.push({
          id: item.id || `${colName}-${item.name}-${out.length}`,
          collectionName: colName,
          name: item.name || "Untitled Request",
          method: String(item.method || "GET").toUpperCase(),
          url: String(item.url || ""),
          headers: Array.isArray(item.headers) ? item.headers : [],
          body:
            typeof item.body === "string"
              ? item.body
              : item.body?.content || item.body?.raw || "",
        });
      }
    }
  }
  for (const col of collections) {
    walk(col.items || [], col.name || "Collection");
  }
  return out;
}

export function defaultFlowEdge(params = {}) {
  return {
    ...params,
    type: "default",
    animated: false,
    style: { stroke: "#8c95a6", strokeWidth: 1.8 },
  };
}
