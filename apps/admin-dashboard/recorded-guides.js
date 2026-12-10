function field(tag, text) {
  const value = document.createElement(tag);
  if (text) value.textContent = text;
  return value;
}

export function createRecordedGuideEditor(request) {
  const panel = field("details");
  panel.className = "studio-map-section recorded-guide-editor";
  panel.append(field("summary", "Алхамчилсан заавар"));
  const actions = field("div");
  actions.className = "studio-map-actions";
  const list = field("select");
  list.setAttribute("aria-label", "Хадгалсан заавар");
  const status = field("p");
  status.setAttribute("role", "status");
  const form = field("div");
  form.hidden = true;
  const title = field("input");
  const description = field("textarea");
  description.rows = 3;
  function label(text, input) {
    const container = field("label", text);
    container.append(input);
    return container;
  }
  const steps = field("ol");
  const controls = field("div");
  controls.className = "studio-map-actions";
  form.append(label("Ажлын нэр", title), label("Үр дүн болон жишээ асуулт", description), steps, controls);
  panel.append(list, actions, status, form);
  let draft;
  let id;
  let current;
  let entries = [];
  let catalog = [];
  let active = true;
  let busy = false;

  function button(parent, text, run) {
    const value = field("button", text);
    value.type = "button";
    value.addEventListener("click", () => void run());
    parent.append(value);
    return value;
  }

  async function run(work) {
    if (busy || !active) return;
    busy = true;
    status.textContent = "";
    try { await work(); }
    catch (error) { if (active) status.textContent = error.message || "Зааврыг нээж чадсангүй."; }
    finally { busy = false; }
  }

  const post = body => request("/walkthroughs", { method: "POST", body });
  async function refresh() {
    const result = await request("/walkthroughs");
    if (!active) return;
    catalog = result.targets;
    targetList.replaceChildren(new Option("Элемент сонгох", ""), ...catalog.map(target => new Option(target.label, target.id)));
    list.replaceChildren(new Option("Заавар сонгох", ""), ...result.guides.map(guide =>
      new Option(guide.title + (guide.status === "draft" ? " · Ноорог" : " · Нийтэлсэн"), guide.id)));
    if (id) list.value = id;
    series.hidden = episode.hidden = !result.pilotAvailable;
  }

  function renderSteps() {
    steps.replaceChildren();
    entries.forEach((entry, index) => {
      const row = field("li");
      row.append(field("p", entry.label ?? entry.target));
      const text = field("textarea");
      text.value = entry.text;
      text.setAttribute("aria-label", "Алхмын тайлбар");
      text.addEventListener("input", () => { entry.text = text.value; });
      const wait = field("select");
      wait.setAttribute("aria-label", "Үргэлжлүүлэх нөхцөл");
      wait.replaceChildren(new Option("Дарсны дараа", "click"), new Option("Бичсэний дараа", "input"), new Option("Хэрэглэгч баталсны дараа", "ack"));
      wait.value = entry.wait;
      wait.addEventListener("change", () => { entry.wait = wait.value; });
      row.append(text, wait);
      if (index > 0) button(row, "Дээш", () => {
        [entries[index - 1], entries[index]] = [entries[index], entries[index - 1]];
        renderSteps();
      });
      const target = catalog.find(candidate => candidate.id === entry.target);
      if (target?.role === "button" && index < entries.length - 1) {
        button(row, "Сүүлийн дарах алхам болгох", () => {
          entry.wait = "click";
          entries.splice(index, 1);
          entries.push(entry);
          renderSteps();
        });
      }
      button(row, "Хасах", () => {
        entries.splice(index, 1);
        renderSteps();
      });
      steps.append(row);
    });
  }

  function open(definition, savedId, publication) {
    if (!active || !definition) return;
    id = savedId;
    draft = definition;
    current = publication;
    title.value = definition.title;
    description.value = definition.description;
    entries = definition.steps.filter(step => step.kind === "guide").map(step => ({ ...step,
      label: catalog.find(target => target.id === step.target)?.label,
    }));
    form.hidden = false;
    form.inert = publication === "published";
    panel.open = true;
    renderSteps();
  }

  function loadPilot(pilot) {
    return run(async () => {
      const result = await post({ action: "pilot", pilot });
      await refresh();
      open(result.definition);
      if (result.skipped) status.textContent = "Бүртгэж чадаагүй алхмуудыг нөхөж оруулна уу.";
    });
  }
  const series = button(actions, "Цуврал үүсгэх ноорог", () => loadPilot("series"));
  const episode = button(actions, "Бүлэг нэмэх ноорог", () => loadPilot("episode"));
  series.hidden = episode.hidden = true;
  const targetList = field("select");
  targetList.setAttribute("aria-label", "Нэмэх элемент");
  controls.append(targetList);
  button(controls, "Алхам нэмэх", () => {
    const target = catalog.find(item => item.id === targetList.value);
    if (!target || entries.length >= 8) return;
    entries.push({ target: target.id, label: target.label, text: target.label, wait: target.role === "textbox" ? "input" : "ack" });
    renderSteps();
  });
  button(controls, "Ноорог хадгалах", () => run(async () => {
    if (!draft || current === "published") return;
    const next = [];
    let lastRoute;
    for (const [index, entry] of entries.entries()) {
      const target = catalog.find(item => item.id === entry.target);
      if (!target) throw new Error("Зааврын нэг элемент бүртгэлээс хасагдсан байна.");
      if (target.route !== lastRoute) {
        next.push({ kind: "navigate", route: target.route });
        lastRoute = target.route;
      }
      const following = catalog.find(item => item.id === entries[index + 1]?.target);
      const verify = entry.wait === "click" && entry.verify === "route." + following?.route ? entry.verify : undefined;
      next.push({ kind: "guide", target: entry.target, text: entry.text.trim(), wait: entry.wait, ...(verify ? { verify } : {}) });
    }
    next.push({ kind: "complete", text: "Зааврын алхмууд дууслаа." });
    const definition = { id: draft.id, title: title.value.trim(), description: description.value.trim(), start: "step0",
      steps: next.map((item, index) => ({ ...item, id: "step" + index, ...(item.kind === "complete" ? {} : { next: "step" + (index + 1) }) })),
    };
    const result = await post({ action: "save", ...(id ? { id } : {}), definition });
    open(result.definition, result.id, "draft");
    await refresh();
    status.textContent = "Нооргийг хадгаллаа.";
  }));
  button(controls, "Studio-д нийтлэх", () => run(async () => {
    if (!id) throw new Error("Эхлээд нооргоо хадгална уу.");
    await post({ action: "publish", id });
    current = "published";
    form.inert = true;
    await refresh();
    status.textContent = "Studio-д нийтэллээ. Widget-д веб хаяг болон дүрээр нийтэлнэ үү.";
  }));
  list.addEventListener("change", () => void run(async () => {
    if (!list.value) return;
    const result = await post({ action: "load", id: list.value });
    open(result.definition, result.id, result.status);
  }));
  panel.addEventListener("toggle", () => { if (panel.open) void run(refresh); });
  return {
    panel,
    fromRecording(result) {
      return run(async () => {
        await refresh();
        open(result.definition);
        if (result.skipped) status.textContent = result.skipped + " алхмыг редакторт нөхөж оруулна уу.";
      });
    },
    dispose() { active = false; },
  };
}
