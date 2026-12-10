import { createRecordedGuideEditor } from "./recorded-guides.js";

function node(tag, value, className) {
  const element = document.createElement(tag);
  if (value !== undefined) element.textContent = value;
  if (className) element.className = className;
  return element;
}
const discoveryStatuses = {
  idle: "",
  preparing: "Браузер нээж байна…",
  ready: "Studio браузер бэлэн.",
  scanning: "SaaS-ийн цэс, таб, modal болон хуудсуудыг уншиж байна…",
  complete: "UI зураглалыг хадгаллаа.",
  paused: "Уншилтыг хадгаллаа. «Үргэлжлүүлэх» товчоор үлдсэн хэсгийг уншуулна уу.",
  "access-required": "Хуудас эсвэл хэрэглэгчийн эрхийг баталгаажуулж чадсангүй. Studio браузерт зөв эрхээр нэвтрээд дахин оролдоно уу.",
  "resume-state-changed": "Одоогийн дэлгэц хадгалсан зураглалын эхлэх төлөвтэй таарахгүй байна. Studio браузерт нэвтэрч, өмнөх эхлэх хуудсаа нээгээд үргэлжлүүлнэ үү.",
  failed: "UI зураглал үүсгэж чадсангүй. Браузер болон SaaS-ийн хаягийг шалгаад дахин оролдоно уу.",
};
const transitionStatuses = {
  observed: "Баталгаажсан",
  "access-required": "Эрх шаардсан",
  unreadable: "Уншиж чадаагүй",
  "action-failed": "Товч эсвэл холбоосыг дарж чадсангүй",
  "page-not-ready": "Хуудас хугацаандаа ачаалж дуусаагүй",
  "unexpected-page": "Хүлээсэн хуудас нээгдээгүй",
  "restore-failed": "Эхлэх дэлгэц рүү буцаж чадсангүй",
  "no-change": "Шинэ төлөв илрээгүй",
  limited: "Уншилтын хязгаарт хүрсэн",
};
const feedbackReasons = {
  missing: "Элемент олдоогүй",
  ambiguous: "Ижил шинжтэй олон элементтэй",
  "link-changed": "Холбоос өөрчлөгдсөн",
  timeout: "Дараагийн төлөв нээгдээгүй",
  expired: "Зааврын хугацаа дууссан",
  "unexpected-page": "Өөр хуудас нээгдсэн",
};

function pagedItems(items, labelOf) {
  const list = node("ul");
  const more = node("button");
  more.type = "button";
  let offset = 0;
  function appendPage() {
    const end = Math.min(offset + 100, items.length);
    for (const item of items.slice(offset, end)) list.append(node("li", labelOf(item)));
    offset = end;
    more.hidden = end === items.length;
    more.textContent = `Дараагийн ${Math.min(100, items.length - end)} элемент`;
  }
  more.addEventListener("click", appendPage);
  appendPage();
  return [list, more];
}

function mapDiff(previous, current) {
  function entries(map) {
    const items = new Map();
    const pages = new Map(map.states.map(state => [state.id, state.page]));
    for (const state of map.states) {
      items.set("page:" + state.page, { label: state.page, page: state.page });
      for (const target of state.targets) {
        const id = JSON.stringify([state.page, target.section, target.role, target.name, target.marker]);
        items.set("target:" + id, { page: state.page, label: `${state.page} · ${[...target.section, target.name || target.marker].join(" → ")}` });
      }
    }
    for (const edge of map.transitions) {
      const { target, kind, href } = edge.action;
      const id = JSON.stringify([target, kind, href, edge.status, pages.get(edge.to) ?? null]);
      items.set("edge:" + id, { page: target.page, label: `${target.page} · ${target.name} → ${pages.get(edge.to) || transitionStatuses[edge.status]}` });
    }
    return items;
  }
  const before = entries(previous);
  const after = entries(current);
  const details = node("details", undefined, "map-state");
  const removed = [...before].filter(([key]) => !after.has(key)).map(([, value]) => value);
  const added = [...after].filter(([key]) => !before.has(key)).map(([, value]) => value);
  const changed = new Set([...removed, ...added].map(value => value.page));
  details.append(node("summary", `Өмнөх хувилбараас · ${changed.size} хуудас өөрчлөгдсөн · +${added.length} / −${removed.length}`));
  details.addEventListener("toggle", function showChanges() {
    if (!details.open) return;
    details.removeEventListener("toggle", showChanges);
    for (const [title, list] of [["Нэмэгдсэн", added], ["Хасагдсан", removed]]) {
      if (list.length) details.append(node("h3", title), ...pagedItems(list, entry => entry.label));
    }
  });
  return details;
}

function guideUsage(usage) {
  const report = node("details", undefined, "map-state");
  report.append(node("summary", "Сүүлийн 30 хоногийн заавар"));
  report.append(node("p", `${usage.started ?? 0} эхэлсэн · ${usage.completed ?? 0} зорьсон элементдээ хүрсэн · ${usage.stopped ?? 0} зогссон`));
  for (const entry of usage.failures ?? []) {
    const item = node("div", undefined, "actions");
    item.append(node("p", `Хувилбар ${entry.revision} · алхам ${entry.step + 1} · ${entry.label || "Өмнөх элементийн ID"} · ${feedbackReasons[entry.reason]} · ${entry.count} удаа`));
    report.append(item);
  }
  return report;
}

function mapResults(saved, draft, loadDom) {
  if (!saved && !draft) return [node("p", "Хадгалсан UI зураглал байхгүй байна.", "empty")];
  const map = draft?.map ?? saved.map;
  const paths = new Set(map.states.map(state => state.page));
  const discovered = new Set([...paths, ...map.transitions.map(edge => edge.action.href), ...(draft?.pending ?? []).map(action => action.href)].filter(Boolean));
  const confirmed = map.transitions.filter(transition => transition.status === "observed").length;
  const summary = node("dl", undefined, "studio-map-summary");
  for (const [label, value] of [
    ["Уншсан хуудас", `${paths.size} / ${discovered.size}`],
    ["Дэлгэцийн төлөв", map.states.length],
    ["Баталгаажсан шилжилт", `${confirmed} / ${map.transitions.length}`],
  ]) {
    const metric = node("div");
    metric.append(node("dt", label), node("dd", value));
    summary.append(metric);
  }
  const version = node("p", draft && saved ? `Дутуу зураглал · Widget ашиглаж буй хувилбар ${saved.revision}`
    : saved ? `Ашиглаж буй хувилбар ${saved.revision} · ${new Date(saved.updatedAt).toLocaleString("mn")}`
    : "Эхний хувилбар уншиж байна.", "secondary");
  const content = [summary, version];
  if (saved?.previousMap) content.push(mapDiff(saved.previousMap, saved.map));
  if (draft?.pending.length) {
    const pending = node("details", undefined, "map-state");
    pending.append(node("summary", `Үргэлжлүүлэн унших ${draft.pending.length} шилжилт`));
    pending.addEventListener("toggle", function showPending() {
      if (!pending.open) return;
      pending.removeEventListener("toggle", showPending);
      pending.append(...pagedItems(draft.pending, action =>
        `${action.target.page} · ${action.target.name || action.target.marker}${action.href ? ` → ${action.href}` : ""}`));
    });
    content.push(pending);
  }
  if (map.limited) content.push(node("p", "Уншилтын хязгаарт хүрсэн тул зарим дэлгэц зураглалд ороогүй."));

  const labelsById = new Map(map.states.map((state, index) => {
    const modal = state.targets.find(target => target.inDialog);
    const name = modal && (modal.guideSection || modal.section.at(-1) || "Modal");
    return [state.id, `${state.page} · ${name ? name + " · " : ""}төлөв ${index + 1}`];
  }));
  for (const state of map.states) {
    const details = node("details", undefined, "map-state");
    const summary = node("summary", `${labelsById.get(state.id)} · ${state.targets.length} UI элемент${state.domNodes === undefined ? "" : ` · ${state.domNodes} DOM зангилаа`}`);
    details.append(summary);
    if (state.domNodes !== undefined) {
      const download = node("button", "DOM бүтэц татах");
      download.type = "button";
      download.addEventListener("click", async () => {
        download.disabled = true;
        try {
          const structure = await loadDom(state.id, Boolean(draft));
          const url = URL.createObjectURL(new Blob([JSON.stringify(structure)], { type: "application/json" }));
          const link = node("a");
          link.href = url;
          link.download = `studio-dom-${state.id}.json`;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          download.textContent = "DOM бүтэц татах";
        } catch {
          download.textContent = "DOM татахыг дахин оролдох";
        } finally {
          download.disabled = false;
        }
      });
      details.append(download);
    }
    if (state.targets.length) {
      function showTargets() {
        if (!details.open) return;
        details.removeEventListener("toggle", showTargets);
        summary.after(...pagedItems(state.targets, target =>
          `${[...target.section, target.name || target.marker].join(" → ")} (${target.role})${target.inspectOnly ? " · Зөвхөн шалгах" : ""}`));
      }
      details.addEventListener("toggle", showTargets);
    }
    if (state.truncated) details.append(node("p", "Элементийн тоо уншилтын хязгаараас давсан."));
    const transitions = map.transitions.filter(transition => transition.from === state.id);
    if (transitions.length) {
      const list = node("ul");
      for (const transition of transitions) {
        const name = transition.action.target.name || transition.action.target.marker;
        const description = transition.to ? labelsById.get(transition.to)
          : [transitionStatuses[transition.status], transition.action.href].filter(Boolean).join(" · ");
        list.append(node("li", `${name} → ${description}${transition.manual ? " · Гараар бүртгэсэн" : ""}`));
      }
      details.append(node("h3", "Шилжилт"), list);
    }
    content.push(details);
  }
  return content;
}


const activeStatuses = new Set(["preparing", "ready", "scanning"]);
const validAudience = /^[a-z][a-z0-9-]{0,40}$/u;
const retryMessage = "Зураглалын мэдээллийг авч чадсангүй. Дахин оролдоно уу.";

export function mountStudioMap({ tenant, getOrigin, request, onState, monitorCleanup }) {
  const panel = node("section", undefined, "studio-map");
  const scopeHint = node("p", tenant.allowedOrigins?.length
    ? "Зүүн жагсаалтаас зураглах SaaS сайтаа сонгоно уу."
    : "Бүртгэлтэй SaaS сайт алга.", "monitor-empty");
  const work = node("div", undefined, "studio-map-work");
  const feedback = node("p", "", "studio-map-status");
  feedback.setAttribute("role", "status");
  const tools = node("div", undefined, "studio-map-tools");
  const audienceLabel = node("label", "Зураглалын эрх");
  audienceLabel.hidden = true;
  const audience = node("input");
  audience.value = "public";
  audience.setAttribute("list", "studio-map-audiences");
  const options = node("datalist");
  options.id = "studio-map-audiences";
  audienceLabel.append(audience, options);
  const actions = node("div", undefined, "studio-map-actions");
  const commands = new Map([
    ["start", "Зураглал үүсгэх"], ["resume", "Үргэлжлүүлэх"], ["close", "Зогсоох"],
    ["record", "Алхам бүртгэх"], ["draft-recording", "Зааврын ноорог үүсгэх"], ["save-recording", "Бүртгэсэн алхмыг хадгалах"], ["discard-recording", "Бүртгэлийг цуцлах"],
  ].map(([action, label]) => {
    const button = node("button", label);
    button.type = "button";
    button.hidden = true;
    button.addEventListener("click", () => { void command(action); });
    actions.append(button);
    return [action, button];
  }));
  const retry = node("button", "Дахин оролдох");
  retry.type = "button";
  retry.hidden = true;
  actions.append(retry);
  tools.append(audienceLabel, actions);

  const results = node("div", undefined, "studio-map-section");
  results.append(node("p", "Үр дүн ачаалж байна…", "monitor-empty"));
  const editor = createRecordedGuideEditor(request);
  work.append(feedback, tools, results, editor.panel);
  panel.append(scopeHint, work);

  let scope = new AbortController();
  let timer;
  let status = "idle";
  let data;
  let rendered;
  let error = "";
  let pending = false;
  let reading = false;
  let pendingAction;
  let roleConfigured = false;
  let disposed = false;
  let automaticStep;
  let automaticJob;
  let preferSaved = false;
  let posting;
  let cleanup = monitorCleanup;

  function update() {
    const hasOrigin = Boolean(getOrigin());
    const name = audience.value.trim();
    const busy = pending || status === "preparing" || status === "scanning";
    const ready = status === "ready";
    const active = activeStatuses.has(status);
    const unavailable = !hasOrigin || !data || !tenant.enabled || !validAudience.test(name) || name === "legacy";
    const configured = Boolean(data?.roleEndpoint);
    work.hidden = !hasOrigin;
    scopeHint.hidden = hasOrigin;
    let message = discoveryStatuses[status] || (!data ? "Зураглалын мэдээлэл ачаалж байна…" : "");
    if (!tenant.enabled) message = "Байгууллага идэвхгүй.";
    else if (pendingAction === "prepare") message = discoveryStatuses.preparing;
    else if (pendingAction === "start" || pendingAction === "resume") message = "Зураглал эхлүүлж байна…";
    else if (data?.recording) message = `Studio браузер дээр modal, дараагийн хэсгийг нээнэ үү. Бүртгэсэн шилжилт ${data.recordedCount}.`;
    else if (status === "scanning" && data?.draft && data.scanBatches) {
      message = `${data.draft.map.states.length} төлөв уншсан · ${data.draft.pending.length} шилжилт үлдсэн`;
    }
    else if (data?.draft?.blocked && (status === "paused" || data.scanResult === "paused")) {
      message = data.draft.blocked === "storage" ? "Зураглал хадгалалтын хязгаарт хүрсэн. Цөөн хуудас хамруулаад дахин эхлүүлнэ үү."
        : "Уншилтын хязгаарт хүрсэн тул зураглал дутуу байна.";
    }
    else if (ready && data?.scanResult) message = discoveryStatuses[data.scanResult];
    else if (ready && name !== "public") message = "Голын браузерт сонгосон эрхээрээ нэвтрээд зураглалаа эхлүүлнэ үү.";
    message = error || message;
    if (feedback.textContent !== message) feedback.textContent = message;
    feedback.dataset.status = error ? "failed" : status;
    feedback.hidden = !feedback.textContent;
    const canScan = !unavailable && !busy && !data?.recording && (name === "public" || (configured && ready));
    const start = commands.get("start");
    start.hidden = !canScan || Boolean(data?.draft && !data.draft.blocked && !data.saved) || Boolean(automaticStep && !error && !ready);
    start.textContent = data?.saved ? "Зураглалыг шинэчлэх" : status === "failed" ? "Дахин оролдох" : "Зураглал үүсгэх";
    const resume = commands.get("resume");
    resume.hidden = !canScan || !data.draft || Boolean(data.draft.blocked) || Boolean(automaticStep && !error && !ready);
    const stop = commands.get("close");
    stop.hidden = status !== "preparing" && status !== "scanning";
    stop.disabled = pending;
    commands.get("record").hidden = !ready || unavailable || busy || Boolean(data?.recording);
    commands.get("draft-recording").hidden = !ready || !data?.recording;
    commands.get("draft-recording").disabled = busy || !data?.capturedSteps;
    commands.get("save-recording").hidden = !ready || !data?.recording;
    commands.get("save-recording").disabled = busy || !data?.recordedCount;
    commands.get("discard-recording").hidden = !ready || !data?.recording;
    commands.get("discard-recording").disabled = busy;
    retry.hidden = pending || active || !tenant.enabled ||
      !(error || (name !== "public" && configured) || (status === "access-required" || status === "resume-state-changed") || data?.saved);
    retry.textContent = error ? "Дахин оролдох" : "Браузерт дахин холбогдох";
    audienceLabel.hidden = !roleConfigured;
    audience.disabled = busy || Boolean(data?.recording);
    tools.hidden = audienceLabel.hidden && [...commands.values(), retry].every(button => button.hidden);
    onState({ origin: getOrigin(), audience: name, status, scanResult: data?.scanResult, active, watching: active || Boolean(pendingAction && pendingAction !== "close"),
      inputLocked: status === "scanning" || Boolean(pendingAction && pendingAction !== "prepare"),
      message: feedback.textContent, hasResult: Boolean(data?.saved || data?.draft) });
  }

  function schedule() {
    clearTimeout(timer);
    if (!disposed && (activeStatuses.has(status) || data?.recording)) timer = setTimeout(() => { void refresh(); }, 850);
  }

  function renderResult() {
    const draft = preferSaved && data.saved ? null : data.draft;
    const key = JSON.stringify([data.saved?.revision, draft?.map.states.map(state => state.id), draft?.map.transitions.length,
      draft?.blocked, draft?.pending, data.usage]);
    if (key === rendered) return;
    rendered = key;
    const origin = getOrigin();
    const role = audience.value.trim();
    const loadDom = (domState, fromDraft) => request(`?${new URLSearchParams({
      origin, audience: role, domState, ...(fromDraft ? { draft: "1" } : {}),
    })}`);
    results.replaceChildren(...mapResults(data.saved, draft, loadDom), guideUsage(data.usage));
  }

  async function read(signal) {
    const query = new URLSearchParams({ origin: getOrigin(), audience: audience.value.trim() });
    const next = await request(`?${query}`, { signal });
    if (signal.aborted) return;
    data = next;
    if (data.jobId) automaticJob = { id: data.jobId, origin: getOrigin(), audience: audience.value.trim() };
    status = data.status;
    error = "";
    options.replaceChildren(...[...new Set(["public", ...data.audiences])].map(name => {
      const option = node("option");
      option.value = name;
      return option;
    }));
    roleConfigured = Boolean(data.roleEndpoint);
    renderResult();
  }

  async function refresh() {
    if (pending || reading || !getOrigin() || disposed) return;
    const { signal } = scope;
    if (!validAudience.test(audience.value.trim())) {
      error = "Зураглалд тохирох эрхийн нэр оруулна уу.";
      update();
      return;
    }
    clearTimeout(timer);
    reading = true;
    try {
      await cleanup;
      if (!signal.aborted) await read(signal);
    }
    catch (cause) { if (!signal.aborted) error = cause.message || retryMessage; }
    finally {
      if (!signal.aborted) {
        reading = false;
        update();
        schedule();
        advanceAutomatically();
      }
    }
  }

  function releaseJob() {
    const job = automaticJob;
    const commandInFlight = posting;
    automaticJob = posting = undefined;
    if (job) {
      cleanup = cleanup.then(async () => {
        await commandInFlight?.catch(() => {});
        if (!job.id) return;
        await request("", { method: "POST", body: {
          action: "close", origin: job.origin, audience: job.audience, jobId: job.id,
        } }).catch(() => {});
      });
    }
    return cleanup;
  }

  function advanceAutomatically() {
    if (!automaticStep || !data || error || pending || disposed) return;
    const step = automaticStep;
    if (step === "reconnect") {
      automaticStep = undefined;
      if (!activeStatuses.has(status)) void command("prepare", step);
      return;
    }
    automaticStep = undefined;
    if (activeStatuses.has(status)) return;
    const restricted = audience.value.trim() !== "public";
    if (restricted && !data.roleEndpoint) return;
    const action = restricted || data.saved || data.draft?.blocked ? "prepare" : data.draft ? "resume" : "start";
    void command(action, step);
  }

  function changeScope({ system = false } = {}) {
    scope.abort();
    scope = new AbortController();
    releaseJob();
    clearTimeout(timer);
    pending = reading = false;
    pendingAction = undefined;
    status = "idle";
    error = "";
    data = rendered = undefined;
    preferSaved = system;
    automaticStep = tenant.enabled && getOrigin() ? "initial" : undefined;
    results.replaceChildren(node("p", "Үр дүн ачаалж байна…", "monitor-empty"));
    if (system) {
      roleConfigured = false;
      audience.value = "public";
      options.replaceChildren();
    }
    update();
    void refresh();
  }

  async function command(action, retryStep) {
    if (pending || disposed || (!retryStep && commands.get(action).hidden)) return;
    if (!retryStep) automaticStep = undefined;
    clearTimeout(timer);
    scope.abort();
    scope = new AbortController();
    const { signal } = scope;
    reading = false;
    pending = true;
    pendingAction = action;
    error = "";
    update();
    const origin = getOrigin();
    const name = audience.value.trim();
    const job = action === "close" ? automaticJob : (automaticJob ??= { origin, audience: name });
    let accepted = false;
    try {
      // Keep the POST alive after navigation so cleanup can close the exact accepted job.
      const submitted = request("", { method: "POST", body: {
        origin, audience: name, action,
        ...(["close", "record", "save-recording", "discard-recording", "draft-recording"].includes(action) && job?.id ? { jobId: job.id } : {}),
      } }).then(result => {
        if (job) job.id = result.jobId;
        return result;
      });
      posting = submitted;
      const result = await submitted;
      accepted = true;
      if (signal.aborted) return;
      if (action === "start" || action === "resume") preferSaved = false;
      if (action === "draft-recording") await editor.fromRecording(result);
      status = result.status;
      pendingAction = undefined;
      update();
      await read(signal);
    } catch (cause) {
      if (!signal.aborted) {
        if (!accepted) automaticStep = retryStep;
        error = cause.message || retryMessage;
      }
    } finally {
      if (!signal.aborted) {
        pending = false;
        pendingAction = undefined;
        update();
        schedule();
        advanceAutomatically();
      }
    }
  }

  retry.addEventListener("click", () => {
    if (!error) automaticStep = "reconnect";
    void refresh();
  });
  audience.addEventListener("change", () => changeScope());
  return {
    panel,
    syncOrigin: () => changeScope({ system: true }),
    dispose() {
      disposed = true;
      editor.dispose();
      clearTimeout(timer);
      scope.abort();
      return releaseJob();
    },
  };
}
