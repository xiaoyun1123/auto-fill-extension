// popup.js — UI logic with multi-entry support + file import
let resumeData = null, rules = null, settings = { apiKey: "", apiUrl: "", model: "", autoFill: true };

document.addEventListener("DOMContentLoaded", async () => {
  await loadResume(); await loadSettings(); await loadRules();
  setupTabs(); setupButtons();
  updateStatus("就绪");
});

// ─── Load / Save ─────────────────────────────────────────

async function loadResume() {
  return new Promise(resolve => {
    chrome.storage.local.get("resumeData", result => {
      resumeData = result.resumeData || getDefaultResume();
      if (!result.resumeData) chrome.storage.local.set({ resumeData });
      renderAllEntries();
      fillBasicFields();
      fillOtherFields();
      resolve();
    });
  });
}

async function loadSettings() {
  return new Promise(resolve => {
    chrome.storage.local.get(["apiKey","apiUrl","model","autoFill"], result => {
      settings.apiKey = result.apiKey || "";
      settings.apiUrl = result.apiUrl || "https://api.deepseek.com/v1/chat/completions";
      settings.model = result.model || "";
      settings.autoFill = result.autoFill !== false;
      document.getElementById("s_apiKey").value = settings.apiKey;
      document.getElementById("s_apiUrl").value = settings.apiUrl;
      document.getElementById("s_model").value = settings.model;
      document.getElementById("s_autoFill").checked = settings.autoFill;
      resolve();
    });
  });
}

async function loadRules() {
  const resp = await fetch(chrome.runtime.getURL("rules/field_mapping.json"));
  rules = await resp.json();
}

function getDefaultResume() {
  return {
    basic: { name:"", gender:"", birth:"", phone:"", email:"", idCard:"", politicalStatus:"", nation:"", nativePlace:"", hukou:"", currentCity:"" },
    education: [{ school:"", degree:"", major:"", start:"", end:"", gpa:"", ranking:"", advisor:"", isKeyLab:false }],
    internships: [{ company:"", position:"", start:"", end:"", description:"" }],
    projects: [{ name:"", role:"", start:"", end:"", techStack:"", description:"" }],
    skills:"", certificates:"", awards:"", languages:"", selfIntro:"",
    socialLinks: { linkedin:"", github:"", website:"" },
    intent: { expectedCity:"", expectedSalary:"", expectedPosition:"", availableDate:"" },
  };
}

// ─── Tabs ────────────────────────────────────────────────

function setupTabs() {
  document.querySelectorAll(".tab").forEach(tab => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach(t => t.classList.remove("active"));
      document.querySelectorAll(".tab-content").forEach(c => c.classList.remove("active"));
      tab.classList.add("active");
      document.getElementById(`tab-${tab.dataset.tab}`).classList.add("active");
    });
  });
}

// ─── Buttons ─────────────────────────────────────────────

function setupButtons() {
  document.getElementById("btnScan").addEventListener("click", handleScan);
  document.getElementById("btnFill").addEventListener("click", handleFill);
  document.getElementById("btnSaveResume").addEventListener("click", saveResume);
  document.getElementById("btnSaveSettings").addEventListener("click", saveSettings);
  document.getElementById("btnExport").addEventListener("click", exportJSON);
  document.getElementById("btnImport").addEventListener("click", () => document.getElementById("jsonImportFile").click());
  document.getElementById("jsonImportFile").addEventListener("change", importJSON);
  document.getElementById("btnImportFile").addEventListener("click", () => document.getElementById("importFileInput").click());
  document.getElementById("importFileInput").addEventListener("change", importResumeFile);
  document.getElementById("btnAddEdu").addEventListener("click", () => { resumeData.education.push({ school:"", degree:"", major:"", start:"", end:"", gpa:"", ranking:"", advisor:"", isKeyLab:false }); renderEntries("edu"); });
  document.getElementById("btnAddInt").addEventListener("click", () => { resumeData.internships.push({ company:"", position:"", start:"", end:"", description:"" }); renderEntries("int"); });
  document.getElementById("btnAddProj").addEventListener("click", () => { resumeData.projects.push({ name:"", role:"", start:"", end:"", techStack:"", description:"" }); renderEntries("proj"); });
}

// ─── Dynamic entry rendering ─────────────────────────────

function renderAllEntries() {
  renderEntries("edu"); renderEntries("int"); renderEntries("proj");
}

function renderEntries(type) {
  const container = document.getElementById(
    type === "edu" ? "eduEntries" : type === "int" ? "intEntries" : "projEntries"
  );
  const arr = type === "edu" ? resumeData.education : type === "int" ? resumeData.internships : resumeData.projects;
  if (!arr.length) arr.push(getEmptyEntry(type));

  container.innerHTML = arr.map((entry, i) => {
    const label = type === "edu" ? "教育" : type === "int" ? "实习" : "项目";
    const removeBtn = arr.length > 1
      ? `<button class="btn-remove" data-type="${type}" data-idx="${i}" title="删除">×</button>`
      : "";
    const fields = renderEntryFields(type, entry, i);
    return `<div class="entry-card">
      <div class="entry-header"><span class="entry-num">${label} ${i + 1}</span>${removeBtn}</div>
      ${fields}
    </div>`;
  }).join("");

  // Bind remove buttons
  container.querySelectorAll(".btn-remove").forEach(btn => {
    btn.addEventListener("click", () => {
      const t = btn.dataset.type;
      const idx = parseInt(btn.dataset.idx);
      const a = t === "edu" ? resumeData.education : t === "int" ? resumeData.internships : resumeData.projects;
      a.splice(idx, 1);
      renderEntries(t);
    });
  });
}

function renderEntryFields(type, entry, i) {
  const prefix = type === "edu" ? "edu" : type === "int" ? "int" : "proj";
  if (type === "edu") {
    return `
      <div class="form-row">
        <div class="form-group flex-1"><label>学校</label><input type="text" id="r_${prefix}_school_${i}" value="${escAttr(entry.school||"")}"></div>
      </div>
      <div class="form-row">
        <div class="form-group flex-1"><label>学历</label><select id="r_${prefix}_degree_${i}"><option value="">--</option><option value="博士" ${entry.degree==="博士"?"selected":""}>博士</option><option value="硕士" ${entry.degree==="硕士"?"selected":""}>硕士</option><option value="本科" ${entry.degree==="本科"?"selected":""}>本科</option><option value="大专" ${entry.degree==="大专"?"selected":""}>大专</option></select></div>
        <div class="form-group flex-1"><label>专业</label><input type="text" id="r_${prefix}_major_${i}" value="${escAttr(entry.major||"")}"></div>
      </div>
      <div class="form-row">
        <div class="form-group flex-1"><label>入学时间</label><input type="text" id="r_${prefix}_start_${i}" value="${escAttr(entry.start||"")}" placeholder="2025-09"></div>
        <div class="form-group flex-1"><label>毕业时间</label><input type="text" id="r_${prefix}_end_${i}" value="${escAttr(entry.end||"")}" placeholder="2027-06"></div>
      </div>`;
  }
  if (type === "int") {
    return `
      <div class="form-group"><label>公司</label><input type="text" id="r_${prefix}_company_${i}" value="${escAttr(entry.company||"")}"></div>
      <div class="form-group"><label>岗位</label><input type="text" id="r_${prefix}_position_${i}" value="${escAttr(entry.position||"")}"></div>
      <div class="form-row">
        <div class="form-group flex-1"><label>开始</label><input type="text" id="r_${prefix}_start_${i}" value="${escAttr(entry.start||"")}" placeholder="2025-08"></div>
        <div class="form-group flex-1"><label>结束</label><input type="text" id="r_${prefix}_end_${i}" value="${escAttr(entry.end||"")}" placeholder="2025-10"></div>
      </div>
      <div class="form-group"><label>工作描述</label><textarea id="r_${prefix}_desc_${i}" rows="3">${escHtml(entry.description||"")}</textarea></div>`;
  }
  return `
    <div class="form-group"><label>项目名称</label><input type="text" id="r_${prefix}_name_${i}" value="${escAttr(entry.name||"")}"></div>
    <div class="form-group"><label>角色</label><input type="text" id="r_${prefix}_role_${i}" value="${escAttr(entry.role||"")}"></div>
    <div class="form-group"><label>项目描述</label><textarea id="r_${prefix}_desc_${i}" rows="3">${escHtml(entry.description||"")}</textarea></div>`;
}

function getEmptyEntry(type) {
  if (type === "edu") return { school:"", degree:"", major:"", start:"", end:"", gpa:"", ranking:"", advisor:"", isKeyLab:false };
  if (type === "int") return { company:"", position:"", start:"", end:"", description:"" };
  return { name:"", role:"", start:"", end:"", techStack:"", description:"" };
}

// ─── Fill basic & other fields ───────────────────────────

function fillBasicFields() {
  const b = resumeData.basic || {};
  setVal("r_name", b.name); setVal("r_gender", b.gender); setVal("r_birth", b.birth);
  setVal("r_phone", b.phone); setVal("r_email", b.email); setVal("r_idCard", b.idCard);
  setVal("r_politicalStatus", b.politicalStatus); setVal("r_nation", b.nation||"");
  setVal("r_nativePlace", b.nativePlace); setVal("r_hukou", b.hukou||"");
  setVal("r_currentCity", b.currentCity||"");
}

function fillOtherFields() {
  setVal("r_skills", resumeData.skills); setVal("r_certificates", resumeData.certificates);
  setVal("r_awards", resumeData.awards); setVal("r_languages", resumeData.languages);
  setVal("r_selfIntro", resumeData.selfIntro);
  const intent = resumeData.intent || {};
  setVal("r_expectedCity", intent.expectedCity||"");
  setVal("r_expectedSalary", intent.expectedSalary||"");
  setVal("r_expectedPosition", intent.expectedPosition||"");
  setVal("r_availableDate", intent.availableDate||"");
}

// ─── Save resume ─────────────────────────────────────────

function saveResume() {
  if (!resumeData) resumeData = getDefaultResume();
  // Basic
  const b = resumeData.basic;
  b.name=val("r_name"); b.gender=val("r_gender"); b.birth=val("r_birth");
  b.phone=val("r_phone"); b.email=val("r_email"); b.idCard=val("r_idCard");
  b.politicalStatus=val("r_politicalStatus"); b.nation=val("r_nation");
  b.nativePlace=val("r_nativePlace"); b.hukou=val("r_hukou");
  b.currentCity=val("r_currentCity");

  // Education
  resumeData.education = readEntryArray("edu", ["school","degree","major","start","end"]);
  // Internships
  resumeData.internships = readEntryArray("int", ["company","position","start","end","description"]);
  // Projects
  resumeData.projects = readEntryArray("proj", ["name","role","description"]);

  // Other
  resumeData.skills=val("r_skills"); resumeData.certificates=val("r_certificates");
  resumeData.awards=val("r_awards"); resumeData.languages=val("r_languages");
  resumeData.selfIntro=val("r_selfIntro");
  resumeData.intent = resumeData.intent || {};
  resumeData.intent.expectedCity=val("r_expectedCity");
  resumeData.intent.expectedSalary=val("r_expectedSalary");
  resumeData.intent.expectedPosition=val("r_expectedPosition");
  resumeData.intent.availableDate=val("r_availableDate");

  chrome.storage.local.set({ resumeData }, () => {
    updateStatus("ok", "简历已保存");
    setTimeout(() => updateStatus("ok"), 2000);
  });
}

function readEntryArray(type, fields) {
  const container = document.getElementById(
    type === "edu" ? "eduEntries" : type === "int" ? "intEntries" : "projEntries"
  );
  const cards = container.querySelectorAll(".entry-card");
  const result = [];
  cards.forEach((card, i) => {
    const entry = {};
    for (const f of fields) {
      const el = document.getElementById(`r_${type}_${f}_${i}`);
      if (el) entry[f] = el.value || "";
    }
    result.push(entry);
  });
  return result.length > 0 ? result : [getEmptyEntry(type)];
}

// ─── File import ─────────────────────────────────────────

async function importResumeFile(e) {
  const file = e.target.files[0];
  if (!file) return;
  e.target.value = "";

  if (!settings.apiKey) {
    updateStatus("warn", "请先在「设置」中配置 API Key"); return;
  }

  const ext = file.name.split(".").pop().toLowerCase();
  if (!["pdf","docx","doc","txt"].includes(ext)) {
    updateStatus("warn", `不支持 .${ext} 格式，请用 PDF/Word/TXT`); return;
  }

  showLoading(`读取 ${file.name}...`);
  try {
    let text = "";
    if (ext === "txt") {
      text = await file.text();
    } else if (ext === "docx" || ext === "doc") {
      if (typeof JSZip === "undefined") throw new Error("JSZip 库未加载，请刷新扩展");
      const arrayBuffer = await file.arrayBuffer();
      const zip = await JSZip.loadAsync(arrayBuffer);
      const docXml = await zip.file("word/document.xml")?.async("string");
      if (!docXml) throw new Error("无法解析 docx，文件可能损坏");
      text = docXml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    } else if (ext === "pdf") {
      text = await extractPdfText(file);
    }

    if (!text || text.trim().length < 20) {
      throw new Error("未能提取到文字（PDF 可能是扫描版，请用 Word 或 TXT）");
    }

    updateLoading("AI 解析简历中...");
    const parsed = await parseResumeWithLLM(text, settings.apiKey, settings.apiUrl, settings.model);

    // Debug info visible in UI
    const tPreview = text.substring(0, 100);
    console.log("Text:", tPreview, "...");
    console.log("Parsed:", JSON.stringify(parsed));

    if (!parsed) throw new Error("AI 返回为空（模型: " + (settings.model || "默认") + "），请尝试改为 deepseek-chat");

    const hasBasic = parsed.basic && Object.values(parsed.basic).some(v => v);
    const hasEdu = parsed.education?.length > 0;
    const hasInt = parsed.internships?.length > 0;

    if (!hasBasic && !hasEdu && !hasInt) {
      const rawPreview = JSON.stringify(parsed).substring(0, 200);
      const textPreview = text.substring(0, 300);
      throw new Error(`提取文字(${text.length}字): "${textPreview}" | AI返回: ${rawPreview}`);
    }

    resumeData = mergeResume(getDefaultResume(), parsed);
    chrome.storage.local.set({ resumeData });
    renderAllEntries();
    fillBasicFields();
    fillOtherFields();
    document.querySelector(".tab[data-tab='resume']").click();
    updateStatus("ok", `已导入 ${file.name}，提取了 ${resumeData.education.length} 段教育 + ${resumeData.internships.length} 段实习`);
  } catch (err) {
    updateStatus("error", err.message);
  }
  hideLoading();
}

async function extractPdfText(file) {
  return new Promise(async (resolve, reject) => {
    try {
      // Set worker path (extension resource)
      if (typeof pdfjsLib !== "undefined") {
        pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("lib/pdf.worker.min.js");
      } else {
        reject(new Error("pdf.js 未加载，请刷新扩展")); return;
      }

      const arrayBuffer = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
      const pages = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        const pageText = content.items.map(item => item.str).join(" ");
        pages.push(pageText);
      }
      const text = pages.join("\n");
      if (text.trim().length < 20) {
        reject(new Error("PDF 未提取到文字，可能是扫描版"));
      } else {
        resolve(text);
      }
    } catch (e) {
      reject(new Error("PDF 解析失败: " + e.message));
    }
  });
}

async function parseResumeWithLLM(text, apiKey, apiUrl, model) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({
      action: "parseResume",
      text, apiKey, apiUrl, model,
      schema: {
        basic: Object.keys(resumeData.basic),
        education: Object.keys(resumeData.education[0] || {}),
        internships: Object.keys(resumeData.internships[0] || {}),
        projects: Object.keys(resumeData.projects[0] || {}),
      }
    }, response => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else if (response.error) reject(new Error(response.error));
      else resolve(response.data);
    });
  });
}

function mergeResume(existing, parsed) {
  if (!parsed) return existing;
  const merged = { ...existing };
  if (parsed.basic) Object.assign(merged.basic, parsed.basic);
  if (parsed.education?.length) merged.education = parsed.education;
  if (parsed.internships?.length) merged.internships = parsed.internships;
  if (parsed.projects?.length) merged.projects = parsed.projects;
  if (parsed.skills) merged.skills = parsed.skills;
  if (parsed.certificates) merged.certificates = parsed.certificates;
  if (parsed.awards) merged.awards = parsed.awards;
  if (parsed.languages) merged.languages = parsed.languages;
  if (parsed.selfIntro) merged.selfIntro = parsed.selfIntro;
  return merged;
}

// ─── Scan & Fill ─────────────────────────────────────────

async function handleScan() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  document.getElementById("fieldCount").textContent = "扫描中...";
  try {
    const result = await chrome.tabs.sendMessage(tab.id, { action: "scanFields" });
    if (!result?.fields) { document.getElementById("fieldCount").textContent = "请刷新页面后重试"; return; }
    const count = result.fields.length;
    document.getElementById("fieldCount").textContent = `检测到 ${count} 个表单字段`;
    document.getElementById("btnFill").disabled = count === 0;
    updateStatus("ok", "扫描完成");

    const preview = document.getElementById("previewArea");
    if (count === 0) { preview.innerHTML = '<p class="muted">此页面未检测到表单字段</p>'; return; }
    if (rules && resumeData) {
      const previewItems = result.fields.slice(0, 15).map(f => ({ ...f, matchedKey: quickMatch(f, rules) }));
      preview.innerHTML = previewItems.map(f =>
        `<div class="preview-item"><span class="field-label">${escAttr(f.label||f.name||f.id||"(无标签)")}</span><span class="field-match">${f.matchedKey||"?"}</span></div>`
      ).join("");
      if (count > 15) preview.innerHTML += `<p class="muted">...以及另外 ${count - 15} 个字段</p>`;
    }
  } catch (e) {
    document.getElementById("fieldCount").textContent = "扫描失败，请刷新页面";
    updateStatus("warn", e.message);
  }
}

function quickMatch(field, rules) {
  const label = field.label || "";
  const hasChineseLabel = /[一-鿿]/.test(label);
  const text = (label+" "+field.name+" "+field.id+" "+field.placeholder).toLowerCase();
  const labelTokens = new Set(label.toLowerCase().replace(/[^a-z0-9一-鿿]+/g, " ").trim().split(/\s+/));
  const allTokens = new Set(text.replace(/[^a-z0-9一-鿿]+/g, " ").trim().split(/\s+/));

  let best = null, bestScore = 0;
  for (const [key, rule] of Object.entries(rules)) {
    for (const kw of rule.keys) {
      const kwLower = kw.toLowerCase();
      // Chinese match (boosted)
      if (/[一-鿿]/.test(kw) && label.includes(kw)) {
        const score = kw.length * 12 + 30;
        if (score > bestScore) { bestScore = score; best = key; }
      }
      // English whole-word match — label only for Chinese-labeled fields
      if (/^[a-z]/.test(kwLower)) {
        const kwTokens = kwLower.replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/);
        const labelMatch = kwTokens.every(t => labelTokens.has(t));
        if (labelMatch && kwTokens.length > 0 && kwTokens.length * 30 > bestScore) {
          bestScore = kwTokens.length * 30; best = key;
        }
        // Fallback full-text match only if no Chinese label
        if (!labelMatch && !hasChineseLabel) {
          const fullMatch = kwTokens.every(t => allTokens.has(t));
          if (fullMatch && kwTokens.length > 0 && kwTokens.length * 20 > bestScore) {
            bestScore = kwTokens.length * 20; best = key;
          }
        }
      }
    }
  }
  return bestScore >= 30 ? best : null;
}

async function handleFill() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  document.getElementById("btnFill").disabled = true;
  document.getElementById("btnFill").textContent = "填充中...";

  const incremental = document.getElementById("chkIncremental").checked;

  try {
    const result = await chrome.tabs.sendMessage(tab.id, {
      action: "fillForm", resumeData, rules,
      apiKey: settings.apiKey, apiUrl: settings.apiUrl, model: settings.model,
      incremental,
    });
    const statusEl = document.getElementById("fillStatus");
    statusEl.classList.remove("hidden");
    if (result.filled > 0) {
      statusEl.className = "status success";
      let msg = `已填充 ${result.filled} / ${result.total} 个字段`;
      if (result.unmatched?.length) msg += `（${result.unmatched.length} 个未匹配）`;
      if (result.cached) msg += " · 缓存命中";
      statusEl.textContent = msg;
      updateStatus("ok", `完成: ${result.filled}/${result.total}`);
      document.getElementById("cacheIndicator").textContent = result.cached ? "⚡缓存" : "";
    } else {
      statusEl.className = "status warn";
      statusEl.textContent = "未填充任何字段，请检查简历数据";
      updateStatus("warn", "无匹配字段");
    }
  } catch (e) {
    const statusEl = document.getElementById("fillStatus");
    statusEl.classList.remove("hidden");
    statusEl.className = "status warn";
    statusEl.textContent = "请刷新页面后重试";
    updateStatus("warn", "错误");
  }
  document.getElementById("btnFill").disabled = false;
  document.getElementById("btnFill").textContent = "一键填充";
}

// ─── Settings ────────────────────────────────────────────

function saveSettings() {
  settings.apiKey=val("s_apiKey"); settings.apiUrl=val("s_apiUrl"); settings.model=val("s_model");
  settings.autoFill=document.getElementById("s_autoFill").checked;
  chrome.storage.local.set(settings, () => { updateStatus("ok","设置已保存"); setTimeout(()=>updateStatus("ok"),2000); });
}

// ─── Export / Import JSON ────────────────────────────────

function exportJSON() {
  saveResume(); // ensure latest data
  const blob = new Blob([JSON.stringify(resumeData,null,2)], {type:"application/json"});
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href=url; a.download="resume_data.json"; a.click();
  URL.revokeObjectURL(url);
}

function importJSON(e) {
  const file = e.target.files[0]; if (!file) return;
  const reader = new FileReader();
  reader.onload = ev => {
    try {
      resumeData = JSON.parse(ev.target.result);
      chrome.storage.local.set({ resumeData });
      renderAllEntries(); fillBasicFields(); fillOtherFields();
      updateStatus("ok","简历数据已导入");
    } catch(err) { updateStatus("warn","JSON 格式错误"); }
  };
  reader.readAsText(file); e.target.value="";
}

// ─── Loading overlay ─────────────────────────────────────

function showLoading(msg) {
  document.getElementById("loadingText").textContent = msg;
  document.getElementById("loadingOverlay").classList.remove("hidden");
}
function updateLoading(msg) { document.getElementById("loadingText").textContent = msg; }
function hideLoading() { document.getElementById("loadingOverlay").classList.add("hidden"); }

// ─── Helpers ─────────────────────────────────────────────

function val(id) { return document.getElementById(id)?.value||""; }
function setVal(id, v) { const el=document.getElementById(id); if(el) el.value=v||""; }
function escAttr(s) { return String(s).replace(/&/g,"&amp;").replace(/"/g,"&quot;").replace(/</g,"&lt;").replace(/>/g,"&gt;"); }
function escHtml(s) { return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"); }
function updateStatus(state, text) {
  const dot=document.getElementById("statusDot"), txt=document.getElementById("statusText");
  dot.className="dot"; if(state==="ok") dot.classList.add("ok"); if(text) txt.textContent=text;
}
