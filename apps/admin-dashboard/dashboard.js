import { createMonitorOrganizations, mountMonitor } from "./monitor.js";

const app = document.querySelector("#app");
const formTemplate = document.querySelector("#organization-form");
const apiRoot = "/api/platform/tenants";
const labels = {
  invalid_tenant: "Нэр, регистр, веб хаяг болон холбоо барих мэдээллээ шалгана уу.",
  company_reg_exists: "Энэ компанийн регистрээр байгууллага бүртгэгдсэн байна.",
  tenant_changed: "Бүртгэл шинэчлэгдсэн байна. Хуудсаа дахин нээгээд өөрчлөлтөө хадгална уу.",
  not_found: "Байгууллагын бүртгэл олдсонгүй.",
  forbidden: "Үйлдэл хийх боломжгүй байна.",
  discovery_busy: "Studio-д өөр зураглал ажиллаж байна. Дууссаны дараа дахин оролдоно уу.",
  discovery_restart_required: "Үргэлжлүүлэх зураглал алга. Зураглалыг дахин эхлүүлнэ үү.",
  discovery_disabled: "Зураглал үүсгэхийн тулд байгууллагыг идэвхжүүлнэ үү.",
  invalid_discovery: "Эхлэх зам болон эрхийн нэрийг шалгана уу.",
  invalid_audience: "Энэ зураглалд тохирох эрхийн нэр сонгоно уу.",
  invalid_role_key: "Ed25519 нийтийн түлхүүрээ PEM хэлбэрээр оруулна уу.",
  role_key_required: "Эхлээд SaaS-ийн эрх баталгаажуулах тохиргоог хадгална уу.",
  studio_login_required: "Studio браузерыг нээж, сонгосон эрхээрээ нэвтэрнэ үү.",
  recording_requires_browser: "Алхам бүртгэхийн тулд Studio браузераа нээнэ үү.",
  recording_required: "Алхам бүртгэл эхлээгүй байна.",
  recording_empty: "Хадгалах шилжилт алга. Studio браузер дээр дараагийн хэсгийг нээнэ үү.",
  recording_conflict: "Зураглалыг хадгалж чадсангүй. Бүртгэсэн алхмыг дахин хадгална уу.",
};
const unavailable = "Үйлдэл амжилтгүй боллоо. Дахин оролдоно уу.";
let navigation = 0;
let disposeMonitor;
let monitorCleanup = Promise.resolve();
let monitorOrganizations;
let monitorTenantRequest;

function node(tag, value, className) {
  const element = document.createElement(tag);
  if (value !== undefined) element.textContent = value;
  if (className) element.className = className;
  return element;
}
function link(text, href, className = "button") {
  const element = node("a", text, className);
  element.href = href;
  return element;
}
function title(text, action) {
  const header = node("div", undefined, "page-title");
  header.append(node("h1", text));
  if (action) header.append(action);
  return header;
}
function status(tenant) {
  return node("span", tenant.enabled ? "Идэвхтэй" : "Идэвхгүй", tenant.enabled ? "status active" : "status inactive");
}
function connection(tenant) {
  return tenant.lastConnectedAt
    ? new Date(tenant.lastConnectedAt).toLocaleString("mn")
    : "Хараахан холбогдоогүй";
}
function detailPath(tenant) {
  return `#/organizations/${tenant.tenantId}`;
}
async function api(path = "", { method = "GET", body, key, signal } = {}) {
  const headers = { Accept: "application/json" };
  if (body) headers["Content-Type"] = "application/json";
  if (key) headers["Idempotency-Key"] = key;
  const response = await fetch(apiRoot + path, { method, headers, body: body && JSON.stringify(body), signal });
  const result = response.status === 204 ? {} : await response.json();
  if (!response.ok) throw new Error(labels[result.error] ?? unavailable);
  return result;
}

async function listView() {
  const offsetText = new URLSearchParams(location.hash.split("?")[1]).get("offset");
  const offset = offsetText && /^\d{1,9}$/u.test(offsetText) ? Number(offsetText) : 0;
  const { tenants, nextOffset } = await api(`?offset=${offset}`);
  const heading = title("Байгууллагууд", link("Байгууллага нэмэх", "#/organizations/new", "button primary"));
  if (!tenants.length) {
    const content = [heading, node("p", "Бүртгэлтэй байгууллага алга.", "empty")];
    if (offset) content.push(link("Өмнөх хуудас", `#/?offset=${Math.max(0, offset - 50)}`));
    return content;
  }

  const table = node("table");
  const head = table.createTHead().insertRow();
  for (const text of ["Байгууллага", "Зөвшөөрсөн хаягууд", "AI туслах", "Төлөв", "Сүүлд холбогдсон"]) {
    const cell = node("th", text);
    cell.scope = "col";
    head.append(cell);
  }
  const body = table.createTBody();
  for (const tenant of tenants) {
    const row = body.insertRow();
    const organization = row.insertCell();
    organization.append(link(tenant.name, detailPath(tenant), "organization-link"));
    organization.append(node("small", tenant.companyReg || tenant.slug, "secondary"));
    const origins = row.insertCell();
    for (const origin of tenant.allowedOrigins) origins.append(node("div", origin, "origin"));
    row.insertCell().textContent = tenant.agentName;
    row.insertCell().append(status(tenant));
    row.insertCell().textContent = connection(tenant);
  }
  const card = node("div", undefined, "table-wrap");
  card.append(table);
  const pages = node("div", undefined, "actions");
  if (offset) pages.append(link("Өмнөх", `#/?offset=${Math.max(0, offset - 50)}`));
  if (nextOffset !== null) pages.append(link("Дараах", `#/?offset=${nextOffset}`));
  return [heading, card, pages];
}

function installationCode(tenant, assets) {
  return [
    "<script",
    `  src="${assets.src}"`,
    `  data-install="${tenant.installationId}"`,
    `  data-api-origin="${assets.apiOrigin}"`,
    `  integrity="${assets.integrity}"`,
    '  crossorigin="anonymous"',
    "  defer",
    "></script>",
  ].join("\n");
}

function publicationPanel(tenant) {
  const panel = node("section", undefined, "panel");
  panel.append(node("h2", "Дэлгэцийн заавар нийтлэх"));
  const form = node("form");
  const origin = node("select");
  const guide = node("select");
  const audience = node("input");
  const success = node("input");
  const feedback = node("p");
  feedback.setAttribute("role", "status");
  const bindings = node("ul");
  const submit = node("button", "Нийтлэх", "primary");
  for (const address of tenant.allowedOrigins) origin.append(new Option(address, address));
  const dolls = tenant.slug === "dolls" || tenant.slug?.startsWith("dollsmanga-");
  audience.value = dolls ? "admin" : "public";
  audience.required = true;
  audience.pattern = "[a-z][a-z0-9\\-]{0,40}";
  success.placeholder = "treatment.priceSaved";
  for (const [text, control] of [
    ["Веб хаяг", origin], ["Studio-д нийтэлсэн заавар", guide], ["Хэрэглэгчийн дүр", audience],
    ["Хадгалалт батлах дохио (заавал биш)", success],
  ]) {
    const label = node("label", text);
    label.append(control);
    form.append(label);
  }
  const path = `/${tenant.tenantId}/ui-guide-publications`;
  let version = 0;
  async function load() {
    const run = ++version;
    const address = origin.value;
    submit.disabled = true;
    guide.replaceChildren();
    bindings.replaceChildren();
    try {
      const result = await api(`${path}?origin=${encodeURIComponent(address)}`);
      if (run !== version) return;
      for (const item of result.guides) {
        const option = new Option(item.title || item.id, item.id);
        option.dataset.signal = item.suggestedSignal ?? "";
        guide.append(option);
      }
      success.value = guide.selectedOptions[0]?.dataset.signal || "";
      if (!result.guides.length) feedback.textContent = "Энэ програмд Studio-д нийтэлсэн заавар алга.";
      for (const binding of result.bindings) {
        const name = result.guides.find(item => item.id === binding.guideId)?.title || binding.guideId;
        const row = node("li", `${name} · ${binding.audience}${binding.active ? "" : " · Идэвхгүй"} `);
        if (binding.active) {
          const disable = node("button", "Идэвхгүй болгох");
          disable.type = "button";
          disable.addEventListener("click", async () => {
            disable.disabled = true;
            try {
              await api(path, { method: "DELETE", body: { origin: address, guideId: binding.guideId, audience: binding.audience } });
              if (origin.value === address) await load();
            } catch (error) {
              feedback.textContent = error instanceof Error ? error.message : unavailable;
              disable.disabled = false;
            }
          });
          row.append(disable);
        }
        bindings.append(row);
      }
      submit.disabled = !guide.options.length;
    } catch (error) {
      if (run === version) feedback.textContent = error instanceof Error ? error.message : unavailable;
    }
  }
  guide.addEventListener("change", () => { success.value = guide.selectedOptions[0]?.dataset.signal || ""; });
  origin.addEventListener("change", () => { feedback.textContent = ""; void load(); });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    submit.disabled = true;
    try {
      await api(path, { method: "POST", body: {
        origin: origin.value, guideId: guide.value, audience: audience.value.trim(), successSignal: success.value.trim() || null,
      } });
      feedback.textContent = "Заавар нийтлэгдлээ.";
      await load();
    } catch (error) {
      feedback.textContent = error instanceof Error ? error.message : unavailable;
      submit.disabled = false;
    }
  });
  form.append(submit);
  panel.append(form, feedback, bindings);
  void load();
  return panel;
}

function detailsView(tenant, assets) {
  const details = node("section", undefined, "panel");
  details.append(node("h2", "Бүртгэлийн мэдээлэл"));
  const fields = node("dl");
  const entries = [
    ["Компанийн регистр", tenant.companyReg],
    ["AI туслахын нэр", tenant.agentName],
    ["Сүүлд холбогдсон", connection(tenant)],
    ["Зөвшөөрсөн веб хаягууд", tenant.allowedOrigins.join("\n")],
    ["Албан хаяг", tenant.address],
    ["Утас", tenant.phoneNumber],
    ["Имэйл", tenant.contactEmail],
  ];
  for (const [label, value] of entries) {
    fields.append(node("dt", label), node("dd", value || "—"));
  }
  const error = node("p", undefined, "error");
  error.setAttribute("role", "alert");
  error.hidden = true;
  const toggle = node("button", tenant.enabled ? "Идэвхгүй болгох" : "Идэвхжүүлэх");
  toggle.type = "button";
  toggle.addEventListener("click", async () => {
    if (tenant.enabled && !window.confirm(`${tenant.name} байгууллагын agent-ыг идэвхгүй болгох уу?`)) return;
    toggle.disabled = true;
    error.hidden = true;
    try {
      await api(`/${tenant.tenantId}/status`, { method: "POST", body: { enabled: !tenant.enabled } });
      if (location.hash === detailPath(tenant)) await render();
    } catch (cause) {
      error.textContent = cause instanceof Error ? cause.message : unavailable;
      error.hidden = false;
    } finally {
      toggle.disabled = false;
    }
  });
  const actions = node("div", undefined, "actions");
  actions.append(status(tenant), toggle, link("Хяналт", detailPath(tenant) + "/monitor"));
  details.append(fields, actions, error);

  const install = node("section", undefined, "panel");
  install.append(node("h2", "SaaS вебэд суулгах"));
  if (assets) {
    const code = node("textarea", undefined, "script");
    code.readOnly = true;
    code.rows = 9;
    code.setAttribute("aria-label", "Суулгах скрипт");
    code.value = installationCode(tenant, assets);
    const copy = node("button", "Суулгах скрипт хуулах", "primary");
    copy.type = "button";
    const feedback = node("span", undefined, "feedback");
    feedback.setAttribute("role", "status");
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(code.value);
        feedback.textContent = "Скрипт хуулагдлаа.";
      } catch {
        code.focus();
        code.select();
        feedback.textContent = "Сонгосон кодыг хуулна уу.";
      }
    });
    const tools = node("div", undefined, "actions");
    tools.append(copy, feedback);
    install.append(node("p", "Кодыг SaaS вебийн үндсэн layout-д, </body> тагийн өмнө нэг удаа байрлуулна."), code, tools);
  } else {
    install.append(node("p", "Суулгах скриптийн хаяг тохируулагдаагүй байна."));
  }

  const panels = node("div", undefined, "details");
  panels.append(details, install);
  return [
    link("← Байгууллагын жагсаалт", "#/", "back"),
    title(tenant.name, link("Мэдээлэл засах", detailPath(tenant) + "/edit", "button primary")),
    panels,
    publicationPanel(tenant),
  ];
}

function roleSettings(tenant) {
  const panel = node("details", undefined, "panel form-panel role-settings");
  const form = node("form", undefined, "organization-form");
  const site = node("select");
  for (const origin of tenant.allowedOrigins) {
    const option = node("option", origin);
    option.value = origin;
    site.append(option);
  }
  const siteLabel = node("label", "SaaS сайт");
  siteLabel.append(site);
  siteLabel.hidden = tenant.allowedOrigins.length < 2;
  const endpoint = node("input");
  endpoint.placeholder = "/api/dap/role";
  const endpointLabel = node("label", "Эрх баталгаажуулах API зам");
  endpointLabel.append(endpoint);
  const key = node("textarea");
  key.rows = 3;
  key.placeholder = "-----BEGIN PUBLIC KEY-----";
  const keyLabel = node("label", "Ed25519 нийтийн түлхүүр");
  keyLabel.append(key);
  const save = node("button", "Хадгалах", "primary");
  save.type = "submit";
  const remove = node("button", "Тохиргоо салгах");
  remove.type = "button";
  const actions = node("div", undefined, "actions");
  actions.append(save, remove);
  const feedback = node("p");
  feedback.setAttribute("role", "status");
  form.append(siteLabel, endpointLabel, keyLabel, actions, feedback);
  panel.append(node("summary", "Зураглалын эрхийн тохиргоо"), form);

  const path = `/${tenant.tenantId}/ui-map`;
  let reading;
  let loaded = false;
  let pending = false;
  let configured = false;

  function update() {
    save.disabled = !loaded || pending || !key.value.trim();
    remove.disabled = !loaded || pending || !configured;
    site.disabled = pending;
  }

  async function load() {
    reading?.abort();
    reading = new AbortController();
    const { signal } = reading;
    loaded = configured = false;
    endpoint.value = key.value = "";
    feedback.textContent = "Тохиргоо ачаалж байна…";
    update();
    try {
      const query = new URLSearchParams({ origin: site.value, audience: "public" });
      const result = await api(`${path}?${query}`, { signal });
      if (signal.aborted) return;
      loaded = true;
      configured = Boolean(result.roleEndpoint);
      endpoint.value = result.roleEndpoint || "";
      feedback.textContent = configured ? "Эрхийн тохиргоо идэвхтэй." : "Энэ сайтад эрхийн тохиргоо алга.";
    } catch (cause) {
      if (!signal.aborted) feedback.textContent = cause.message || unavailable;
    } finally {
      if (!signal.aborted) update();
    }
  }

  async function saveKey(publicKey) {
    pending = true;
    update();
    try {
      const result = await api(path, { method: "POST", body: {
        origin: site.value, action: "key", endpoint: endpoint.value.trim() || (tenant.slug?.startsWith("dollsmanga-") ? "/api/auth/dap-role" : "/api/dap/role"), publicKey,
      } });
      configured = result.keyConfigured;
      if (!configured) endpoint.value = "";
      key.value = "";
      feedback.textContent = configured ? "Эрхийн тохиргоог хадгаллаа." : "Эрхийн тохиргоог салгалаа.";
    } catch (cause) {
      feedback.textContent = cause.message || unavailable;
    } finally {
      pending = false;
      update();
    }
  }

  panel.addEventListener("toggle", () => { if (panel.open && !loaded && !pending) void load(); });
  site.addEventListener("change", () => { void load(); });
  key.addEventListener("input", update);
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!save.disabled) void saveKey(key.value.trim());
  });
  remove.addEventListener("click", () => { void saveKey(null); });
  update();
  return panel;
}

function formView(tenant) {
  const fragment = formTemplate.content.cloneNode(true);
  const form = fragment.querySelector("form");
  const error = form.querySelector(".error");
  const submit = form.querySelector('button[type="submit"]');
  let previousPayload;
  let createKey;
  if (tenant) {
    for (const name of ["name", "companyReg", "agentName", "address", "phoneNumber", "contactEmail"]) {
      form.elements.namedItem(name).value = tenant[name] ?? "";
    }
    form.elements.namedItem("allowedOrigins").value = tenant.allowedOrigins.join("\n");
    form.querySelector(".cancel").href = detailPath(tenant);
  }
  form.addEventListener("submit", async event => {
    event.preventDefault();
    submit.disabled = true;
    error.hidden = true;
    const formData = new FormData(form);
    const value = field => String(formData.get(field) ?? "").trim();
    const body = {
      name: value("name"),
      companyReg: value("companyReg"),
      allowedOrigins: value("allowedOrigins").split("\n").map(origin => origin.trim()).filter(Boolean),
    };
    for (const name of ["agentName", "address", "phoneNumber", "contactEmail"]) {
      const text = value(name);
      if (text) body[name] = text;
    }

    const currentNavigation = navigation;
    try {
      let result;
      if (tenant) {
        result = await api(`/${tenant.tenantId}`, { method: "PATCH", body: { ...body, revision: tenant.revision } });
      } else {
        const payload = JSON.stringify(body);
        if (payload !== previousPayload) {
          createKey = crypto.randomUUID();
          previousPayload = payload;
        }
        result = await api("", { method: "POST", body, key: createKey });
      }
      if (navigation === currentNavigation) location.hash = detailPath(result.tenant);
    } catch (cause) {
      error.textContent = cause instanceof Error ? cause.message : unavailable;
      error.hidden = false;
    } finally {
      submit.disabled = false;
    }
  });
  const panel = node("section", undefined, "panel form-panel");
  panel.append(fragment);
  const page = [title(tenant ? "Байгууллагын мэдээлэл засах" : "Шинэ байгууллага"), panel];
  if (tenant?.allowedOrigins.length) page.push(roleSettings(tenant));
  return page;
}

function showMonitor(tenant, options) {
  const { root: directory } = monitorOrganizations;
  const scroll = directory.scrollTop;
  const focused = directory.contains(document.activeElement);
  monitorCleanup = disposeMonitor?.() ?? monitorCleanup;
  const monitor = mountMonitor(tenant, { organizations: monitorOrganizations, monitorCleanup, ...options });
  disposeMonitor = monitor.dispose;
  app.replaceChildren(monitor.root);
  directory.scrollTop = scroll;
  if (focused) directory.querySelector('[aria-current="page"]')?.focus({ preventScroll: true });
}

async function renderMonitor(tenantId, request) {
  monitorTenantRequest?.abort();
  monitorTenantRequest = undefined;
  const firstVisit = !monitorOrganizations;
  monitorOrganizations ??= createMonitorOrganizations((offset, signal) => api(`?offset=${offset}`, { signal }));
  app.classList.add("monitor-route");
  showMonitor(null, {
    tenantId,
    emptyMessage: tenantId ? "Байгууллагын мэдээлэл ачаалж байна…" : "Зүүн жагсаалтаас байгууллагаа сонгоно уу.",
  });
  if (!tenantId) return;
  const pending = new AbortController();
  monitorTenantRequest = pending;
  try {
    const { tenant } = await api(`/${tenantId}`, { signal: pending.signal });
    if (navigation !== request || pending.signal.aborted) return;
    showMonitor(tenant, {
      tenantId,
      mapRequest: (query, options) => api(`/${tenantId}/ui-map${query}`, options),
    });
    if (firstVisit) monitorOrganizations.root.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  } catch (cause) {
    if (navigation !== request || pending.signal.aborted) return;
    showMonitor(null, { tenantId, emptyMessage: cause instanceof Error ? cause.message : unavailable });
  }
}

async function render() {
  const request = ++navigation;
  let [path] = location.hash.slice(1).split("?");
  if (/^\/organizations\/[a-f0-9-]{36}\/ui-map$/u.test(path)) {
    path = path.replace(/\/ui-map$/u, "/monitor");
    history.replaceState(history.state, "", `#${path}`);
  }
  const match = /^\/organizations\/([a-f0-9-]{36})(\/(?:edit|monitor))?$/u.exec(path);
  const monitoring = path === "/monitor" || match?.[2] === "/monitor";
  const section = monitoring ? "monitor" : "organizations";
  for (const anchor of document.querySelectorAll("[data-section]")) {
    if (anchor.dataset.section === section) anchor.setAttribute("aria-current", "page");
    else anchor.removeAttribute("aria-current");
  }
  app.setAttribute("aria-busy", "true");
  try {
    if (monitoring) {
      await renderMonitor(match?.[1], request);
      return;
    }

    monitorTenantRequest?.abort();
    monitorTenantRequest = undefined;
    monitorCleanup = disposeMonitor?.() ?? monitorCleanup;
    disposeMonitor = undefined;
    monitorOrganizations?.dispose();
    monitorOrganizations = undefined;
    app.classList.remove("monitor-route");
    app.replaceChildren(node("p", "Ачаалж байна…", "empty"));

    let contents;
    if (path === "/organizations/new") {
      contents = formView();
    } else if (match) {
      const { tenant, assets } = await api(`/${match[1]}`);
      if (navigation !== request) return;
      contents = match[2] === "/edit" ? formView(tenant) : detailsView(tenant, assets);
    } else {
      contents = await listView();
    }
    if (navigation === request) app.replaceChildren(...contents);
  } catch (cause) {
    if (navigation !== request) return;
    const error = node("p", cause instanceof Error ? cause.message : unavailable, "error");
    error.setAttribute("role", "alert");
    app.replaceChildren(error, link("Байгууллагын жагсаалт", "#/"));
  } finally {
    if (navigation === request) app.setAttribute("aria-busy", "false");
  }
}

window.addEventListener("hashchange", () => { void render(); });
void render();
