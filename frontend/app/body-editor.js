import { els } from "./dom.js";
import { createVarHighlightInput, updateGqlVarsHighlight, updateRawHighlight } from "./body-highlight.js";
import { ensureTabBody, formatBytes, getActiveTab } from "./utils.js";
import { bodyEngine } from "./state.js";

function renderFormDataRows(body) {
  els.bodyFormdataRows.innerHTML = "";
  if (!body.formData.length) {
    body.formData.push({ enabled: true, key: "", type: "text", value: "", file: null });
  }
  body.formData.forEach((row, idx) => {
    const el = document.createElement("div");
    el.className = "body-kv-row";

    const check = document.createElement("input");
    check.type = "checkbox";
    check.className = "body-kv-check";
    check.checked = row.enabled !== false;
    check.addEventListener("change", () => {
      row.enabled = check.checked;
    });

    const keyField = createVarHighlightInput({
      placeholder: "Key",
      value: row.key || "",
      onInput: (val) => {
        row.key = val;
      },
    });

    const typeSelect = document.createElement("select");
    typeSelect.className = "select-input body-kv-type";
    typeSelect.innerHTML = `<option value="text">Text</option><option value="file">File</option>`;
    typeSelect.value = row.type === "file" ? "file" : "text";
    typeSelect.addEventListener("change", () => {
      row.type = typeSelect.value;
      renderFormDataRows(body);
    });

    el.appendChild(check);
    el.appendChild(keyField.wrap);
    el.appendChild(typeSelect);

    if (row.type === "file") {
      const fileWrap = document.createElement("div");
      fileWrap.className = "body-kv-file-wrap";

      const fileInput = document.createElement("input");
      fileInput.type = "file";
      fileInput.className = "hidden";

      const pickBtn = document.createElement("button");
      pickBtn.type = "button";
      pickBtn.className = "btn btn-ghost btn-xs";
      pickBtn.textContent = row.file ? "Change" : "Select File";
      pickBtn.addEventListener("click", () => fileInput.click());

      const fileLabel = document.createElement("span");
      fileLabel.className = "body-kv-file-name";
      fileLabel.textContent = row.file
        ? `${row.file.name} (${formatBytes(row.file.size)})`
        : "No file selected";

      fileInput.addEventListener("change", async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        const buf = await file.arrayBuffer();
        row.file = {
          name: file.name,
          type: file.type || "application/octet-stream",
          size: file.size,
          bytes: new Uint8Array(buf),
        };
        renderFormDataRows(body);
      });

      fileWrap.appendChild(fileInput);
      fileWrap.appendChild(pickBtn);
      fileWrap.appendChild(fileLabel);
      el.appendChild(fileWrap);
    } else {
      const valField = createVarHighlightInput({
        placeholder: "Value",
        value: row.value || "",
        onInput: (val) => {
          row.value = val;
        },
      });
      el.appendChild(valField.wrap);
    }

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn btn-ghost btn-xs";
    delBtn.title = "Remove row";
    delBtn.textContent = "×";
    delBtn.addEventListener("click", () => {
      body.formData.splice(idx, 1);
      renderFormDataRows(body);
    });
    el.appendChild(delBtn);

    els.bodyFormdataRows.appendChild(el);
  });
}

function renderUrlencodedRows(body) {
  els.bodyUrlencodedRows.innerHTML = "";
  if (!body.urlencoded.length) {
    body.urlencoded.push({ enabled: true, key: "", value: "" });
  }
  body.urlencoded.forEach((row, idx) => {
    const el = document.createElement("div");
    el.className = "body-kv-row";

    const check = document.createElement("input");
    check.type = "checkbox";
    check.className = "body-kv-check";
    check.checked = row.enabled !== false;
    check.addEventListener("change", () => {
      row.enabled = check.checked;
    });

    const keyField = createVarHighlightInput({
      placeholder: "Key",
      value: row.key || "",
      onInput: (val) => {
        row.key = val;
      },
    });

    const valField = createVarHighlightInput({
      placeholder: "Value",
      value: row.value || "",
      onInput: (val) => {
        row.value = val;
      },
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn btn-ghost btn-xs";
    delBtn.title = "Remove row";
    delBtn.textContent = "×";
    delBtn.addEventListener("click", () => {
      body.urlencoded.splice(idx, 1);
      renderUrlencodedRows(body);
    });

    el.appendChild(check);
    el.appendChild(keyField.wrap);
    el.appendChild(valField.wrap);
    el.appendChild(delBtn);
    els.bodyUrlencodedRows.appendChild(el);
  });
}

function renderBinaryInfo(body) {
  if (body.binary) {
    els.bodyBinaryInfo.textContent = `${body.binary.name} (${formatBytes(body.binary.size)}, ${body.binary.type})`;
    els.bodyBinaryClearBtn.classList.remove("hidden");
  } else {
    els.bodyBinaryInfo.textContent = "No file selected";
    els.bodyBinaryClearBtn.classList.add("hidden");
  }
}

export function renderBodyEditor(body) {
  const mode = body.mode || "none";
  document.querySelectorAll('input[name="body-mode"]').forEach((radio) => {
    radio.checked = radio.value === mode;
  });

  for (const m of bodyEngine.BODY_MODES) {
    const pane = document.getElementById(`body-pane-${m}`);
    if (pane) pane.classList.toggle("hidden", m !== mode);
  }

  els.bodyRawControls.classList.toggle("hidden", mode !== "raw");
  els.bodyDot.classList.toggle("hidden", mode === "none");

  els.bodyRawFormat.value = body.rawFormat || "json";
  els.reqBody.value = body.raw || "";
  updateRawHighlight();

  renderFormDataRows(body);
  renderUrlencodedRows(body);
  renderBinaryInfo(body);

  els.bodyGqlQuery.value = body.graphql?.query || "";
  els.bodyGqlVars.value = body.graphql?.variables || "";
  updateGqlVarsHighlight();
}


document.querySelectorAll('input[name="body-mode"]').forEach((radio) => {
  radio.addEventListener("change", () => {
    const body = ensureTabBody(getActiveTab());
    body.mode = radio.value;
    renderBodyEditor(body);
  });
});

els.bodyRawFormat.addEventListener("change", () => {
  const body = ensureTabBody(getActiveTab());
  body.rawFormat = els.bodyRawFormat.value;
  updateRawHighlight();
});

els.bodyBeautifyBtn.addEventListener("click", () => {
  const body = ensureTabBody(getActiveTab());
  try {
    const formatted = JSON.stringify(JSON.parse(els.reqBody.value), null, 2);
    els.reqBody.value = formatted;
    body.raw = formatted;
    updateRawHighlight();
  } catch (_) {
    // Invalid JSON — leave as-is
  }
});

els.reqBody.addEventListener("input", () => {
  const body = ensureTabBody(getActiveTab());
  body.raw = els.reqBody.value;
  updateRawHighlight();
});

els.reqBody.addEventListener("scroll", () => {
  els.reqBodyBackdrop.scrollTop = els.reqBody.scrollTop;
  els.reqBodyBackdrop.scrollLeft = els.reqBody.scrollLeft;
});

els.bodyFormdataAdd.addEventListener("click", () => {
  const body = ensureTabBody(getActiveTab());
  body.formData.push({ enabled: true, key: "", type: "text", value: "", file: null });
  renderFormDataRows(body);
});

els.bodyUrlencodedAdd.addEventListener("click", () => {
  const body = ensureTabBody(getActiveTab());
  body.urlencoded.push({ enabled: true, key: "", value: "" });
  renderUrlencodedRows(body);
});

els.bodyBinarySelectBtn.addEventListener("click", () => {
  els.bodyBinaryInput.click();
});

els.bodyBinaryInput.addEventListener("change", async () => {
  const file = els.bodyBinaryInput.files?.[0];
  if (!file) return;
  const buf = await file.arrayBuffer();
  const body = ensureTabBody(getActiveTab());
  body.binary = {
    name: file.name,
    type: file.type || "application/octet-stream",
    size: file.size,
    bytes: new Uint8Array(buf),
  };
  els.bodyBinaryInput.value = "";
  renderBinaryInfo(body);
});

els.bodyBinaryClearBtn.addEventListener("click", () => {
  const body = ensureTabBody(getActiveTab());
  body.binary = null;
  renderBinaryInfo(body);
});

els.bodyGqlQuery.addEventListener("input", () => {
  const body = ensureTabBody(getActiveTab());
  body.graphql = body.graphql || { query: "", variables: "" };
  body.graphql.query = els.bodyGqlQuery.value;
});

els.bodyGqlVars.addEventListener("input", () => {
  const body = ensureTabBody(getActiveTab());
  body.graphql = body.graphql || { query: "", variables: "" };
  body.graphql.variables = els.bodyGqlVars.value;
  updateGqlVarsHighlight();
});

els.bodyGqlVars.addEventListener("scroll", () => {
  els.bodyGqlVarsBackdrop.scrollTop = els.bodyGqlVars.scrollTop;
  els.bodyGqlVarsBackdrop.scrollLeft = els.bodyGqlVars.scrollLeft;
});

