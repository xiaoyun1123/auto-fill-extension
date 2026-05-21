// content.js — DOM scanner + form filler for job application auto-fill
// v1.2: incremental fill, native event dispatch, mapping cache, site overrides
(function () {
  "use strict";

  // ─── Mapping cache (in-memory, per-content-script lifetime) ────────

  const cachedMappings = {}; // { pageKey -> { fieldDedupKey -> schemaKey, _fieldCount: N, _ts: Date } }

  function getPageKey() {
    return window.location.origin + window.location.pathname;
  }

  function getCachedMappings(fieldCount) {
    const entry = cachedMappings[getPageKey()];
    if (entry && entry._fieldCount === fieldCount) {
      return entry; // cache hit, DOM structure matches
    }
    return null;
  }

  function setCachedMappings(mappings, fieldCount) {
    cachedMappings[getPageKey()] = {
      ...mappings,
      _fieldCount: fieldCount,
      _ts: Date.now(),
    };
  }

  // ─── Helpers ────────────────────────────────────────────

  function getLabel(el) {
    const doc = el.ownerDocument;
    if (el.id) {
      const label = doc.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (label) return label.textContent.trim();
    }
    const parentLabel = el.closest("label");
    if (parentLabel) return parentLabel.textContent.replace(/\s+/g, " ").trim();
    let sib = el.previousElementSibling;
    while (sib) {
      if (["LABEL", "SPAN"].includes(sib.tagName) && sib.textContent.trim()) {
        return sib.textContent.trim();
      }
      sib = sib.previousElementSibling;
    }
    const wrapper = el.closest("div, .form-item, .el-form-item, .field, .form-group, .moka-form-item, .application-field");
    if (wrapper) {
      const lbl = wrapper.querySelector("label, .label, .form-label, .el-form-item__label, .moka-form-item__label");
      if (lbl) return lbl.textContent.replace(/\s+/g, " ").trim();
    }
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      const ref = doc.getElementById(labelledBy);
      if (ref) return ref.textContent.trim();
    }
    if (el.placeholder) return el.placeholder.trim();
    return "";
  }

  function getAllFormFields() {
    const fields = [];
    const seen = new Set();
    const selectors = [
      "input:not([type='hidden']):not([type='submit']):not([type='button']):not([type='reset']):not([type='image']):not([type='file'])",
      "textarea",
      "select",
    ];
    for (const sel of selectors) {
      for (const el of document.querySelectorAll(sel)) {
        const path = el.id || el.name || el.getAttribute("data-field") ||
          `${el.tagName}_${el.placeholder || ""}_${getLabel(el)}`;
        const dedupKey = String(path);
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);

        const style = window.getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden" ||
            el.type === "hidden" || el.type === "file") continue;

        const label = getLabel(el);
        if (!label && !el.name && !el.id && !el.placeholder) continue;

        fields.push({
          domPath: dedupKey,
          tag: el.tagName.toLowerCase(),
          type: el.type || "text",
          id: el.id || "",
          name: el.name || "",
          placeholder: el.placeholder || "",
          label: label,
          value: el.value || "",
          element: el,
        });
      }
    }
    return fields;
  }

  function isFieldFilled(el) {
    const tag = el.tagName.toLowerCase();
    if (tag === "select") {
      return el.selectedIndex > 0 && el.options[el.selectedIndex]?.value !== "";
    }
    if (el.type === "checkbox" || el.type === "radio") {
      return el.checked;
    }
    return el.value && el.value.trim() !== "";
  }

  // ─── Native event dispatch (React / Angular safe) ────────

  function setNativeValue(el, value) {
    const descriptor = Object.getOwnPropertyDescriptor(
      el.tagName === "INPUT" ? HTMLInputElement.prototype :
      el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype :
      HTMLSelectElement.prototype,
      "value"
    );
    if (descriptor?.set) {
      descriptor.set.call(el, value);
    } else {
      el.value = value;
    }
  }

  function dispatchNativeInput(el) {
    el.dispatchEvent(new InputEvent("input", {
      bubbles: true,
      cancelable: true,
      composed: true,
      inputType: "insertText",
      data: el.value,
    }));
  }

  function dispatchNativeChange(el) {
    el.dispatchEvent(new Event("change", { bubbles: true, cancelable: true, composed: true }));
  }

  function dispatchAll(el) {
    dispatchNativeInput(el);
    dispatchNativeChange(el);
  }

  // ─── Site overrides ──────────────────────────────────────

  let siteOverrides = null;

  async function loadSiteOverrides() {
    if (siteOverrides !== null) return siteOverrides;
    try {
      const resp = await fetch(chrome.runtime.getURL("rules/site_overrides.json"));
      if (resp.ok) {
        siteOverrides = await resp.json();
      } else {
        siteOverrides = {};
      }
    } catch (_) {
      siteOverrides = {};
    }
    return siteOverrides;
  }

  function detectSiteOverride(overrides) {
    if (!overrides) return null;
    const url = window.location.href;
    for (const [siteKey, config] of Object.entries(overrides)) {
      if (siteKey.startsWith("_")) continue; // skip _comment etc.
      if (config.urlPattern) {
        const patterns = config.urlPattern.split("|");
        for (const pat of patterns) {
          if (url.includes(pat.trim())) return config;
        }
      }
    }
    return null;
  }

  function matchBySiteOverride(field, siteConfig) {
    const searchText = (field.label + " " + field.name + " " + field.id).toLowerCase();

    // 1) CSS selector overrides (e.g. Greenhouse #first_name)
    if (siteConfig.overrides) {
      for (const [sel, schemaKey] of Object.entries(siteConfig.overrides)) {
        try {
          if (field.element.matches(sel) || field.element.closest(sel)) {
            return { key: schemaKey, score: 300 };
          }
        } catch (_) {}
      }
    }

    // 2) Label-based overrides (e.g. Moka / Beisen Chinese labels)
    if (siteConfig.labelOverrides) {
      for (const [lbl, schemaKey] of Object.entries(siteConfig.labelOverrides)) {
        if (field.label === lbl || field.label.includes(lbl) || lbl.includes(field.label)) {
          return { key: schemaKey, score: 250 };
        }
      }
    }

    // 3) Attribute-based overrides (e.g. Workday data-automation-id)
    if (siteConfig.attrOverrides) {
      for (const [attr, mappings] of Object.entries(siteConfig.attrOverrides)) {
        const val = (field.element.getAttribute(attr) || "").toLowerCase();
        for (const [attrVal, schemaKey] of Object.entries(mappings)) {
          if (val === attrVal || val.includes(attrVal)) {
            return { key: schemaKey, score: 300 };
          }
        }
      }
    }

    return null;
  }

  // ─── Rule-based matching ──────────────────────────────────

  function tokenize(text) {
    return text.toLowerCase()
      .replace(/[^a-z0-9一-鿿]+/g, " ")
      .trim()
      .split(/\s+/);
  }

  function matchByRules(fields, rules, siteConfig) {
    const matched = {};
    const unmatched = [];

    for (const field of fields) {
      // ── First: site override takes priority ──
      if (siteConfig) {
        const override = matchBySiteOverride(field, siteConfig);
        if (override) {
          if (!matched[override.key]) matched[override.key] = [];
          matched[override.key].push({ ...field, score: override.score });
          continue;
        }
      }

      // Separate label tokens from name/id tokens — label is more reliable
      const labelText = field.label.toLowerCase();
      const labelTokens = new Set(tokenize(field.label));
      const hasChineseLabel = /[一-鿿]/.test(field.label);
      const searchText = (field.label + " " + field.name + " " + field.id + " " + field.placeholder).toLowerCase();
      const allTokens = new Set(tokenize(field.label + " " + field.name + " " + field.id + " " + field.placeholder));

      let bestScore = 0;
      let bestKey = null;

      for (const [schemaKey, rule] of Object.entries(rules)) {
        for (const kw of rule.keys) {
          const kwLower = kw.toLowerCase();

          // 1. Exact ID match
          if (field.id === kwLower && bestScore < 200) {
            bestScore = 200;
            bestKey = schemaKey;
            break;
          }

          // 2. Exact label/text match
          if (searchText === kwLower && bestScore < 100) {
            bestScore = 100;
            bestKey = schemaKey;
          }

          // 3. Whole-word token match (English) — LABEL ONLY, to prevent
          //    name="education" from overriding 中文 label "学校名称"
          if (/^[a-z]/.test(kwLower)) {
            const kwTokens = tokenize(kwLower);
            const allLabelFound = kwTokens.every(t => labelTokens.has(t));
            if (allLabelFound && kwTokens.length > 0 && bestScore < 80) {
              bestScore = 80;
              bestKey = schemaKey;
            } else {
              // Fallback: full-text token match, lower score.
              // Skip if label is Chinese — Chinese label should match via step 4, not via English name/id
              if (!hasChineseLabel) {
                const allFullFound = kwTokens.every(t => allTokens.has(t));
                if (allFullFound && kwTokens.length > 0 && bestScore < 50) {
                  bestScore = 50;
                  bestKey = schemaKey;
                }
              }
            }
          }

          // 4. Chinese exact match — boosted to compete with English name/id
          if (/[一-鿿]/.test(kw) && field.label.includes(kw)) {
            const score = kw.length * 12 + 30; // "学校"(2)=54, "学校名称"(4)=78, "毕业院校"(4)=78
            if (score > bestScore) {
              bestScore = score;
              bestKey = schemaKey;
            }
          }

          // 5. Fallback substring match
          if (bestScore < 50 && searchText.includes(kwLower) && kwLower.length > 3) {
            const score = kwLower.length;
            if (score > bestScore) {
              bestScore = score;
              bestKey = schemaKey;
            }
          }
        }
      }

      if (bestKey && bestScore >= 30) {
        if (!matched[bestKey]) matched[bestKey] = [];
        matched[bestKey].push({ ...field, score: bestScore });
      } else {
        unmatched.push(field);
      }
    }

    for (const key of Object.keys(matched)) {
      matched[key].sort((a, b) => b.score - a.score);
    }
    return { matched, unmatched };
  }

  // ─── Field filling (with incremental support) ─────────────

  function getValueByPath(data, path) {
    const parts = path.split(".");
    let v = data;
    for (const p of parts) {
      if (v == null) return "";
      if (Array.isArray(v)) v = v[0]; // Take first entry for education[]/internships[]/projects[]
      v = v[p];
    }
    return v || "";
  }

  function fillFieldEl(el, value, type, incremental) {
    if (!value) return false;

    // Incremental: skip if already filled
    if (incremental && isFieldFilled(el)) return false;

    const tag = el.tagName.toLowerCase();

    if (tag === "select") {
      let found = false;
      for (const opt of el.options) {
        if (opt.text.includes(value) || opt.value.includes(value) || value.includes(opt.text)) {
          setNativeValue(el, opt.value);
          found = true;
          break;
        }
      }
      if (!found && el.options.length > 0) {
        for (const opt of el.options) {
          const sim = similarity(opt.text.toLowerCase(), value.toLowerCase());
          if (sim > 0.5) {
            setNativeValue(el, opt.value);
            found = true;
            break;
          }
        }
      }
      if (found) {
        dispatchAll(el);
        return true;
      }
      return false;
    }

    if (type === "date" || el.type === "date") {
      const parsed = parseDate(value);
      if (parsed) {
        setNativeValue(el, parsed);
        dispatchAll(el);
        return true;
      }
      return false;
    }

    if (el.type === "checkbox") {
      el.checked = (value === "true" || value === true || value === "男");
      dispatchNativeChange(el);
      return true;
    }

    if (el.type === "radio") {
      if (el.value.toLowerCase().includes(value.toLowerCase()) ||
          value.toLowerCase().includes(el.value.toLowerCase())) {
        el.checked = true;
        dispatchNativeChange(el);
        return true;
      }
      return false;
    }

    // Default: text-type inputs, textareas
    setNativeValue(el, value);
    dispatchAll(el);
    return true;
  }

  function parseDate(val) {
    const m1 = val.match(/(\d{4})[年\-\/.](\d{1,2})[月\-\/.](\d{1,2})/);
    if (m1) return `${m1[1]}-${m1[2].padStart(2, "0")}-${m1[3].padStart(2, "0")}`;
    const m2 = val.match(/(\d{4})[年\-\/.](\d{1,2})/);
    if (m2) return `${m2[1]}-${m2[2].padStart(2, "0")}`;
    return val;
  }

  function similarity(a, b) {
    const setA = new Set(a.split(""));
    const setB = new Set(b.split(""));
    const intersection = new Set([...setA].filter(x => setB.has(x)));
    const union = new Set([...setA, ...setB]);
    return intersection.size / union.size;
  }

  function highlight(el, success) {
    const origOutline = el.style.outline;
    const origTransition = el.style.transition;
    el.style.transition = "outline 0.3s";
    el.style.outline = success ? "2px solid #22c55e" : "2px solid #f59e0b";
    setTimeout(() => {
      el.style.outline = origOutline || "";
      el.style.transition = origTransition || "";
    }, 5000);
  }

  // ─── Main flow ───────────────────────────────────────────

  async function scanAndMatch(resumeData, rules, apiKey, apiUrl, model, incremental) {
    const fields = getAllFormFields();
    if (fields.length === 0) {
      return { filled: 0, total: 0, unmatched: [], errors: ["页面未检测到表单字段"] };
    }

    // 1) Check mapping cache first
    const cached = incremental ? getCachedMappings(fields.length) : null;

    let matched, unmatched;

    if (cached) {
      // Use cached mappings: group fields by cached schemaKey
      matched = {};
      unmatched = [];
      const seenFields = new Set();
      for (const [dedupKey, schemaKey] of Object.entries(cached)) {
        if (dedupKey.startsWith("_")) continue;
        const field = fields.find(f => f.domPath === dedupKey);
        if (field) {
          if (!matched[schemaKey]) matched[schemaKey] = [];
          matched[schemaKey].push({ ...field, score: 500 });
          seenFields.add(dedupKey);
        }
      }
      for (const f of fields) {
        if (!seenFields.has(f.domPath)) unmatched.push(f);
      }
    } else {
      // 2) Load site overrides
      let siteConfig = null;
      try {
        const overrides = await loadSiteOverrides();
        siteConfig = detectSiteOverride(overrides);
      } catch (_) {}

      // 3) Run full matching
      const result = matchByRules(fields, rules, siteConfig);
      matched = result.matched;
      unmatched = result.unmatched;

      // 4) Cache the mapping for next time
      const mappingToCache = {};
      for (const [key, flist] of Object.entries(matched)) {
        for (const f of flist) {
          mappingToCache[f.domPath] = key;
        }
      }
      setCachedMappings(mappingToCache, fields.length);
    }

    // 5) LLM matching for unmatched fields
    let llmMatches = {};
    if (unmatched.length > 0 && apiKey) {
      try {
        llmMatches = await llmMatchFields(unmatched, resumeData, apiKey, apiUrl, model);
      } catch (e) {
        console.warn("LLM matching failed:", e.message);
      }
    }

    // 6) Fill fields
    let filled = 0;
    const filledFields = [];

    for (const [schemaKey, fieldList] of Object.entries(matched)) {
      const value = getValueByPath(resumeData, schemaKey);
      if (!value) continue;
      const rule = rules[schemaKey];
      for (const field of fieldList) {
        if (fillFieldEl(field.element, String(value), rule?.type || "text", incremental)) {
          filled++;
          filledFields.push(field);
          highlight(field.element, true);
        }
      }
    }

    for (const [fieldIdx, schemaKey] of Object.entries(llmMatches)) {
      const idx = parseInt(fieldIdx);
      if (idx < unmatched.length) {
        const value = getValueByPath(resumeData, schemaKey);
        if (value && fillFieldEl(unmatched[idx].element, String(value), "text", incremental)) {
          filled++;
          filledFields.push(unmatched[idx]);
          highlight(unmatched[idx].element, true);
          // Update cache with LLM result
          const key = getPageKey();
          if (cachedMappings[key]) {
            cachedMappings[key][unmatched[idx].domPath] = schemaKey;
          }
        }
      }
    }

    // Highlight unmatched
    for (const field of unmatched) {
      if (!llmMatches.hasOwnProperty(unmatched.indexOf(field).toString())) {
        highlight(field.element, false);
      }
    }

    return {
      filled,
      total: fields.length,
      unmatched: unmatched.filter((_, i) => !llmMatches.hasOwnProperty(i.toString())),
      filledFields,
      cached: !!cached,
    };
  }

  // ─── LLM matching ────────────────────────────────────────

  async function llmMatchFields(unmatchedFields, resumeData, apiKey, apiUrl, model) {
    const fieldDescs = unmatchedFields.map((f, i) => ({
      index: i,
      label: f.label,
      name: f.name,
      id: f.id,
      type: f.type,
      placeholder: f.placeholder,
    }));
    const schemaDescs = describeSchemaForLLM(resumeData);
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        { action: "llmMatch", fields: fieldDescs, schema: schemaDescs, apiKey, apiUrl, model },
        (response) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          if (response.error) reject(new Error(response.error));
          else resolve(response.matches || {});
        }
      );
    });
  }

  function describeSchemaForLLM(data) {
    const desc = [];
    if (data.basic)
      for (const [k, v] of Object.entries(data.basic)) {
        if (v) desc.push(`basic.${k}: ${v}`);
      }
    if (data.education?.[0])
      for (const [k, v] of Object.entries(data.education[0])) {
        if (v) desc.push(`education.${k}: ${v}`);
      }
    if (data.internships?.[0])
      for (const [k, v] of Object.entries(data.internships[0])) {
        if (v) desc.push(`internship.${k}: ${v}`);
      }
    if (data.projects?.[0])
      for (const [k, v] of Object.entries(data.projects[0])) {
        if (v) desc.push(`project.${k}: ${v}`);
      }
    ["skills", "certificates", "awards", "languages", "selfIntro"].forEach((k) => {
      if (data[k]) desc.push(`${k}: ${data[k]}`);
    });
    if (data.intent)
      for (const [k, v] of Object.entries(data.intent)) {
        if (v) desc.push(`intent.${k}: ${v}`);
      }
    return desc;
  }

  // ─── Message handler ────────────────────────────────────

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.action === "scanFields") {
      const fields = getAllFormFields();
      sendResponse({
        count: fields.length,
        fields: fields.map((f) => ({
          label: f.label,
          name: f.name,
          id: f.id,
          type: f.type,
          tag: f.tag,
          placeholder: f.placeholder,
        })),
      });
      return true;
    }

    if (msg.action === "fillForm") {
      const { resumeData, rules, apiKey, apiUrl, model, incremental } = msg;
      scanAndMatch(resumeData, rules, apiKey, apiUrl, model, incremental).then(sendResponse);
      return true;
    }
  });
})();
