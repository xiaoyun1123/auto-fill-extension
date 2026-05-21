// background.js — Service worker: LLM API + data bridge
// Supports both OpenAI and Anthropic API formats

const DEFAULT_API_URL = "https://api.deepseek.com/v1/chat/completions";
const DEFAULT_MODEL = "deepseek-chat";

// ─── Unified API caller ──────────────────────────────────

function isAnthropicEndpoint(url) {
  return (url || DEFAULT_API_URL).includes("/anthropic");
}

function normalizeUrl(raw) {
  let url = raw || DEFAULT_API_URL;
  // Autocomplete Anthropic endpoint: /anthropic → /anthropic/v1/messages
  if (url.includes("/anthropic") && !url.endsWith("/messages")) {
    url = url.replace(/\/anthropic\/?$/, "/anthropic/v1/messages");
  }
  return url;
}

async function callLLM(prompt, apiKey, apiUrl, model, maxTokens = 2000) {
  const url = normalizeUrl(apiUrl || DEFAULT_API_URL);
  const isAnthropic = isAnthropicEndpoint(url);
  const mdl = model || DEFAULT_MODEL;

  let body, headers;
  if (isAnthropic) {
    body = JSON.stringify({
      model: mdl,
      messages: [{ role: "user", content: prompt }],
      max_tokens: maxTokens,
    });
    headers = {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    };
  } else {
    body = JSON.stringify({
      model: mdl,
      messages: [{ role: "user", content: prompt }],
      temperature: 0,
      max_tokens: maxTokens,
    });
    headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    };
  }

  const response = await fetch(url, { method: "POST", headers, body });

  if (!response.ok) {
    const errBody = await response.text().catch(() => "");
    throw new Error(`API error ${response.status}: ${errBody.substring(0, 200)}`);
  }

  const data = await response.json();

  // Parse response based on format
  if (isAnthropic) {
    // Anthropic: { content: [{ type: "text", text: "..." }] }
    return data.content?.[0]?.text || "";
  }
  // OpenAI: { choices: [{ message: { content: "..." } }] }
  return data.choices?.[0]?.message?.content || "";
}

function extractJSON(text) {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("No JSON found in response");
  return JSON.parse(m[0]);
}

// ─── LLM field matching ──────────────────────────────────

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.action === "llmMatch") {
    handleLlmMatch(msg.fields, msg.schema, msg.apiKey, msg.apiUrl, msg.model)
      .then(sendResponse)
      .catch(e => sendResponse({ error: e.message }));
    return true;
  }
});

async function handleLlmMatch(fields, schemaDescs, apiKey, apiUrl, model) {
  if (!apiKey) return { error: "No API key configured" };
  if (!fields?.length) return { matches: {} };

  const schemaText = schemaDescs.join("\n");
  const fieldsText = fields
    .map(f => `[${f.index}] label="${f.label}" name="${f.name}" id="${f.id}" type="${f.type}" placeholder="${f.placeholder}"`)
    .join("\n");

  const prompt = `Match each form field to the most appropriate resume data key. Return ONLY a JSON object. No explanation.

Resume keys and values:
${schemaText}

Form fields:
${fieldsText}

Return: {"0": "basic.name", "1": "education.school", ...}`;

  try {
    const content = await callLLM(prompt, apiKey, apiUrl, model, 500);
    const parsed = extractJSON(content);
    const valid = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (!isNaN(parseInt(k)) && typeof v === "string") valid[k] = v;
    }
    return { matches: valid };
  } catch (e) {
    console.warn("LLM matching failed:", e.message);
    return { matches: {} };
  }
}

// ─── Resume parsing from file text ────────────────────────

async function handleParseResume(text, schema, apiKey, apiUrl, model) {
  if (!apiKey) throw new Error("请先在「设置」中配置 API Key");
  if (!text || text.trim().length < 20) throw new Error("文本太短，无法解析");

  const prompt = `Extract structured resume data from this resume text. Return ONLY a JSON object. No explanation.

Schema:
- basic: { ${schema.basic.join(", ")} }
- education: [{ ${schema.education.join(", ")} }]
- internships: [{ ${schema.internships.join(", ")} }]
- projects: [{ ${schema.projects.join(", ")} }]
- skills: string
- certificates: string
- awards: string
- languages: string
- selfIntro: string

Resume text:
${text.substring(0, 8000)}

Return valid JSON only. For education/internships/projects, create one entry per distinct item found.`;

  const content = await callLLM(prompt, apiKey, apiUrl, model, 2000);
  console.log("LLM response length:", content?.length, "preview:", content?.substring(0, 200));
  return extractJSON(content);
}

// ─── Storage helpers ──────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.action === "getResume") {
    chrome.storage.local.get("resumeData", r => sendResponse({ data: r.resumeData || null }));
    return true;
  }
  if (msg.action === "saveResume") {
    chrome.storage.local.set({ resumeData: msg.data }, () => {
      sendResponse(chrome.runtime.lastError ? { error: chrome.runtime.lastError.message } : { ok: true });
    });
    return true;
  }
  if (msg.action === "getSettings") {
    chrome.storage.local.get(["apiKey","apiUrl","autoFill"], r => {
      sendResponse({ apiKey: r.apiKey || "", apiUrl: r.apiUrl || "", autoFill: r.autoFill !== false });
    });
    return true;
  }
  if (msg.action === "saveSettings") {
    chrome.storage.local.set({
      apiKey: msg.apiKey || "", apiUrl: msg.apiUrl || "", autoFill: msg.autoFill !== false
    }, () => sendResponse({ ok: true }));
    return true;
  }
  if (msg.action === "parseResume") {
    handleParseResume(msg.text, msg.schema, msg.apiKey, msg.apiUrl, msg.model)
      .then(data => sendResponse({ data }))
      .catch(e => sendResponse({ error: e.message }));
    return true;
  }
});
