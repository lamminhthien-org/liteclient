import { jsStr, buildJsonPathAccessor } from "./templates.js";

function buildContractSnippets(contract, phase = "after") {
  if (!contract || typeof contract !== "object") return [];
  const snippets = [];
  const name = contract.name || "API Contract";
  const req = contract.request || {};
  const res = contract.response || null;

  if (phase === "before") {
    if (req.body && req.body.raw && String(req.body.raw).trim()) {
      let formatted = req.body.raw;
      try {
        const parsed = JSON.parse(req.body.raw);
        formatted = JSON.stringify(parsed, null, 2);
        snippets.push({
          id: `contract-payload-${contract.id}`,
          phase: "before",
          category: "Contract",
          name: `Set Payload (${name})`,
          description: "Populate pm.request.body from the saved API contract payload.",
          code: `pm.request.body = JSON.stringify(${formatted}, null, 2);`,
        });
      } catch (_) {
        snippets.push({
          id: `contract-payload-${contract.id}`,
          phase: "before",
          category: "Contract",
          name: `Set Payload (${name})`,
          description: "Populate pm.request.body from the saved API contract payload.",
          code: `pm.request.body = ${jsStr(req.body.raw)};`,
        });
      }
    }

    const qParams = Array.isArray(req.queryParams) ? req.queryParams.filter((q) => q && q.key) : [];
    if (qParams.length > 0) {
      const lines = qParams.map(
        (q) => `pm.environment.set(${jsStr(q.key)}, ${jsStr(q.value ?? "")});`
      );
      snippets.push({
        id: `contract-params-${contract.id}`,
        phase: "before",
        category: "Contract",
        name: `Set Query Param Vars (${qParams.length})`,
        description: "Seed environment variables from the saved contract's query params.",
        code: lines.join("\n"),
      });
    }
    return snippets;
  }

  // After response snippets
  if (res) {
    const expectedStatus = Number.isFinite(Number(res.status)) ? Number(res.status) : 200;
    const fields = Array.isArray(contract.schema?.responseFields)
      ? contract.schema.responseFields.slice(0, 8)
      : [];

    const assertLines = [
      `pm.test(${jsStr(`Contract: ${name} (HTTP ${expectedStatus})`)}, () => {`,
      `  pm.expect(pm.response.code).to.equal(${expectedStatus});`,
    ];
    if (fields.length > 0) {
      assertLines.push(`  const data = pm.response.json();`);
      for (const f of fields) {
        const accessor = buildJsonPathAccessor("data", f.path);
        if (f.type === "array") {
          assertLines.push(`  pm.expect(${accessor}).to.be.an("array");`);
        } else {
          assertLines.push(`  pm.expect(${accessor}).to.not.equal(undefined);`);
        }
      }
    }
    assertLines.push(`});`);

    snippets.push({
      id: `contract-assert-${contract.id}`,
      phase: "after",
      category: "Contract",
      name: `Validate Contract (${name})`,
      description: `Assert HTTP ${expectedStatus} and ${fields.length} response schema field(s).`,
      code: assertLines.join("\n"),
    });

    const extractable = fields.filter((f) =>
      /(^|\.)(id|token|access_token|accessToken|refreshToken|uuid|slug)$/i.test(f.path)
    );
    if (extractable.length > 0) {
      const extLines = [`const data = pm.response.json();`];
      for (const f of extractable.slice(0, 4)) {
        const accessor = buildJsonPathAccessor("data", f.path);
        const varName = f.path.replace(/[^A-Za-z0-9_]/g, "_");
        extLines.push(`if (${accessor} !== undefined) pm.environment.set(${jsStr(varName)}, String(${accessor}));`);
      }
      snippets.push({
        id: `contract-extract-${contract.id}`,
        phase: "after",
        category: "Contract",
        name: `Extract Contract Fields (${name})`,
        description: `Save ${extractable.slice(0, 4).map((f) => f.path).join(", ")} to environment.`,
        code: extLines.join("\n"),
      });
    }
  }

  return snippets;
}

function buildBuilderStepsFromContract(contract, phase = "after") {
  if (!contract || typeof contract !== "object") return [];
  const steps = [];
  if (phase === "before") {
    const qParams = Array.isArray(contract.request?.queryParams)
      ? contract.request.queryParams.filter((q) => q && q.key)
      : [];
    for (const q of qParams.slice(0, 6)) {
      steps.push({
        type: "set_env",
        key: q.key,
        valueType: "string",
        value: q.value ?? "",
      });
    }
    return steps;
  }

  const res = contract.response;
  if (res) {
    steps.push({
      type: "assert_status",
      operator: "equals",
      expected: String(Number.isFinite(Number(res.status)) ? Number(res.status) : 200),
    });
    const fields = Array.isArray(contract.schema?.responseFields)
      ? contract.schema.responseFields.slice(0, 5)
      : [];
    for (const f of fields) {
      if (f.type === "array") {
        steps.push({
          type: "assert_json_field",
          path: f.path,
          operator: "is_array",
          expected: "",
        });
      } else {
        steps.push({
          type: "assert_json_field",
          path: f.path,
          operator: "exists",
          expected: "",
        });
      }
    }
  }
  return steps;
}

export { buildContractSnippets, buildBuilderStepsFromContract };
