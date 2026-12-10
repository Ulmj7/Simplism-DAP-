(() => {
  const script = document.currentScript;
  const installationId = script?.dataset.install;
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u.test(installationId ?? "")) return;

  let apiOrigin;
  try {
    const api = new URL(script.dataset.apiOrigin);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(api.hostname);
    if (api.origin !== script.dataset.apiOrigin || (api.protocol !== "https:" && !(local && api.protocol === "http:"))) return;
    apiOrigin = api.origin;
  } catch {
    return;
  }

  const installed = Symbol.for("dap.widget.installations");
  const active = window[installed] ??= new Set();
  const key = `${apiOrigin}:${installationId}`;
  if (active.has(key)) return;
  active.add(key);

  const api = `${apiOrigin}/api/widget/v1/${installationId}`;
  const serviceUnavailable = "AI үйлчилгээ түр боломжгүй байна. Дахин оролдоно уу.";
  const invalidQuestion = "1–500 тэмдэгттэй асуулт бичнэ үү.";

  function request(path, options = {}) {
    return fetch(api + path, {
      ...options, credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(path === "/ui-guide" ? 17_000 : 10_000),
    });
  }

  async function bootstrap() {
    const response = await request("/bootstrap", { method: "POST" });
    if (!response.ok) return null;
    const result = await response.json();
    return typeof result?.name === "string" && typeof result.session === "string" && result.session ? result : null;
  }

  function element(tag, text, style) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (style) Object.assign(node.style, style);
    return node;
  }

  function statusMessage(status) {
    if (status === 401) return "Сесс дууссан байна. Дахин оролдоно уу.";
    if (status === 404) return "Энэ вебэд туслах түр боломжгүй байна.";
    if (status === 422) return invalidQuestion;
    if (status === 429) return "Хэт олон асуулт илгээсэн байна. Түр хүлээгээд дахин оролдоно уу.";
    return serviceUnavailable;
  }

  function destination(raw, currentPage = false) {
    try {
      const url = new URL(raw, location.href);
      if (url.origin !== location.origin || url.username || url.password || url.href.length > 400) return null;
      if (url.search && !currentPage) return null;
      if (url.hash && (!/^#!?\//u.test(url.hash) || url.hash.includes("?"))) {
        if (!currentPage || /^#!?\//u.test(url.hash)) return null;
        return url.pathname;
      }
      return url.pathname + url.hash;
    } catch { return null; }
  }
  function currentRoute() {
    return destination(location.href, true);
  }
  function invalidField(node) {
    return Boolean(node?.matches("[aria-invalid=true],[aria-invalid=grammar],[aria-invalid=spelling],input:invalid,select:invalid,textarea:invalid"));
  }

  function safeLabel(value) {
    const text = (value ?? "").normalize("NFKC").trim().replace(/\s+/gu, " ");
    return text.length <= 120 && !/[\p{Cc}\p{Cf}]|\b[^\s@]+@[^\s@]+\.[^\s@]+|\d(?:[\s().+-]*\d){6}/u.test(text) ? text : "";
  }

  function passwordChangeQuestion(query) {
    const text = query.normalize("NFKC").toLowerCase();
    return /(?:password|нууц үг|nuuts\s+ug)/u.test(text) &&
      /(?:change|update|solih|solix|солих|солимоор|өөрчлөх)/u.test(text);
  }

  function visibleControl(node) {
    return Boolean(node?.isConnected && node.getClientRects().length && !node.disabled &&
      !node.closest("[hidden],[inert],[aria-hidden=true]") && getComputedStyle(node).visibility === "visible");
  }

  function credentialFields(fields) {
    const current = [];
    const next = [];
    for (const node of fields) {
      if (!visibleControl(node)) continue;
      const key = `${node.name} ${node.id}`.toLowerCase().replace(/[-_]/gu, "");
      if (node.matches('[autocomplete~="current-password"]') || /\b(?:current|old)password(?:\b|\[)/u.test(key)) current.push(node);
      else if (node.matches('[autocomplete~="new-password"]') ||
          /\b(?:new|confirm|repeat)password(?:\b|\[)/u.test(key) || /\bpassword(?:confirm|confirmation)\b/u.test(key)) next.push(node);
    }
    return { current, next };
  }

  function passwordChangeForm() {
    const forms = new Set([...document.querySelectorAll('input[type="password"]')].filter(visibleControl).map(node => node.form).filter(Boolean));
    const matching = [...forms].filter(form => {
      const { current, next } = credentialFields(form.querySelectorAll('input[type="password"]'));
      return sameOriginForm(form) && current.length === 1 && next.length >= 1 && next.length <= 2;
    });
    return matching.length === 1 ? matching[0] : undefined;
  }

  function sameOriginForm(form) {
    return Boolean(form && URL.canParse(form.action) && new URL(form.action).origin === location.origin &&
      (!form.target || form.target === "_self"));
  }

  function screenControls(reader) {
    const entries = reader.scan().sort((a, b) => Number(Boolean(b.target.inDialog)) - Number(Boolean(a.target.inDialog))).slice(0, 256);
    const navigation = "nav,[role=navigation],[role=menu],[role=menubar],[role=tablist]";
    const blocked = "tr,[role=row],[role=gridcell],[role=option],[role=alert],[role=status],[role=log]";
    const ranked = entries.filter(({ node, target, disabled }) => {
      const closed = node.closest("details:not([open])");
      return !disabled && (target.name || target.marker) &&
        (!closed || node.closest("summary")?.parentElement === closed);
    }).map(({ node, target }) => {
      const listed = node.closest("li,[role=listitem]") && !node.closest(navigation);
      const label = safeLabel(target.guideLabel || (!listed && !node.closest(blocked) ? target.name : ""));
      const rank = Number(Boolean(target.inDialog)) * 8 + Number(Boolean(target.guideLabel || target.marker)) * 4 +
        Number(Boolean(label)) * 2 + Number(Boolean(node.closest(navigation)));
      return { target, node, label, rank };
    });
    return ranked.sort((a, b) => b.rank - a.rank).slice(0, 64);
  }

  function createPageGuide(host, root, panel, requestGuide, ask, resumeGuide, report, reportWorkflow, setStatus, openPanel) {
    const reader = createUiReader(host);
    let route = currentRoute();
    let highlighted;
    let activeError;
    let revision = 0;
    let lastInteraction;
    const progressKey = `dap-progressive-guide:${key}`;
    const progressLifetime = 10 * 60_000;
    let progress;
    let nextControl;
    let credentialForm;
    let beforeScreen;
    try {
      const saved = JSON.parse(sessionStorage.getItem(progressKey));
      if (typeof saved?.query === "string" && saved.query.length <= 500 && Array.isArray(saved.completed) &&
          saved.completed.length <= 12 && saved.expires > Date.now() && saved.expires <= Date.now() + progressLifetime) {
        progress = saved;
      }
    } catch { /* Within-page guidance also works without storage. */ }

    function saveProgress(value) {
      progress = value;
      try {
        if (value) sessionStorage.setItem(progressKey, JSON.stringify(value));
        else sessionStorage.removeItem(progressKey);
      } catch { /* Within-page guidance also works without storage. */ }
    }

    function clearProgress() {
      nextControl = undefined;
      beforeScreen = undefined;
      saveProgress(undefined);
    }
    const ring = element("div", undefined, { position: "fixed", pointerEvents: "none", border: "3px solid #149487",
      borderRadius: "7px", zIndex: "2147483000", boxSizing: "border-box" });
    const tip = element("div", undefined, { position: "fixed", pointerEvents: "none", padding: "7px 10px",
      background: "#145c55", color: "white", font: "14px system-ui", borderRadius: "6px",
      maxWidth: "min(260px, calc(100vw - 20px))", zIndex: "2147483001" });
    tip.setAttribute("role", "status");
    tip.hidden = ring.hidden = true;
    root.append(ring, tip);
    const dialogTip = element("div", undefined, {
      position: "sticky", bottom: "0", background: "#145c55", color: "white",
      padding: "6px 8px", pointerEvents: "none", font: "14px system-ui",
    });
    dialogTip.setAttribute("data-ai-ignore", "");
    dialogTip.setAttribute("role", "status");
    const nextLink = element("a", "Хуудас руу очих", { display: "inline-block", margin: "8px 0", color: "#145c55" });
    nextLink.hidden = true;
    nextLink.style.display = "none";
    panel.append(nextLink);

    function hideHighlight() {
      if (highlighted?.dialog) {
        const { node, outline, priority, applied } = highlighted;
        if (node.style.outline === applied && node.style.getPropertyPriority("outline") === "important") {
          node.style.setProperty("outline", outline, priority);
        }
        dialogTip.remove();
      }
      highlighted = null;
      ring.hidden = tip.hidden = true;
    }
    function placeHighlight() {
      if (!highlighted) return;
      const { node, error, dialog } = highlighted;
      if (!(highlighted.localCredential ? visibleControl(node) : reader.available(node)) || (error && !invalidField(node))) {
        hideHighlight();
        return;
      }
      if (dialog) {
        ring.hidden = tip.hidden = true;
        return;
      }
      const rect = node.getBoundingClientRect();
      const onScreen = rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;
      ring.hidden = tip.hidden = !onScreen;
      if (!onScreen) return;
      Object.assign(ring.style, { left: `${rect.left - 3}px`, top: `${rect.top - 3}px`,
        width: `${rect.width + 6}px`, height: `${rect.height + 6}px` });
      const left = Math.max(8, Math.min(rect.left, innerWidth - tip.offsetWidth - 8));
      const top = rect.bottom + tip.offsetHeight + 8 < innerHeight ? rect.bottom + 6 : Math.max(8, rect.top - tip.offsetHeight - 6);
      Object.assign(tip.style, { left: `${left}px`, top: `${top}px` });
    }
    function highlight(node, message, error = false, localCredential = false) {
      hideHighlight();
      const dialog = node.closest("dialog[open]");
      highlighted = { node, error, dialog, localCredential, outline: node.style.outline, priority: node.style.getPropertyPriority("outline") };
      tip.textContent = message;
      if (dialog) {
        node.style.setProperty("outline", "3px solid rgb(20, 148, 135)", "important");
        highlighted.applied = node.style.outline;
        dialogTip.textContent = message;
        dialog.append(dialogTip);
      }
      if (!error) node.scrollIntoView({ block: "nearest", inline: "nearest" });
      placeHighlight();
    }
    function clearNextLink() {
      nextLink.hidden = true;
      nextLink.style.display = "none";
      nextLink.removeAttribute("href");
    }

    function showCredentialStep() {
      if (!credentialForm?.isConnected) return;
      const { current, next } = credentialFields(credentialForm.querySelectorAll('input[type="password"]'));
      if (!current.length || !next.length) return;
      const fields = [
        ...current.map(node => ({ node, instruction: "Одоогийн нууц үгээ оруулна уу." })),
        ...next.map((node, index) => ({ node, instruction: index ? "Шинэ нууц үгээ давтан оруулна уу." : "Шинэ нууц үгээ оруулна уу." })),
      ];
      // Inspect only completion locally. Password values, field identities and input events never leave the browser.
      const index = fields.findIndex(({ node }) => !node.value || invalidField(node));
      if (index !== -1) {
        const { node, instruction } = fields[index];
        const message = `Алхам ${index + 1} · ${instruction}`;
        highlight(node, message, false, true);
        setStatus(message);
        return;
      }
      const buttons = [...credentialForm.elements].filter(node =>
        node.matches('button[type="submit"],input[type="submit"],button:not([type])') && visibleControl(node) &&
        !node.hasAttribute("formaction") && !node.hasAttribute("formtarget"));
      const message = `Алхам ${fields.length + 1} · Нууц үг солих товчийг дарна уу.`;
      if (buttons.length === 1) highlight(buttons[0], message, false, true);
      else hideHighlight();
      setStatus(message);
    }
    const mapped = createMappedGuide(reader, {
      storageKey: `dap-ui-route-v3:${key}`, report, currentRoute, destination, openPanel, highlight,
      clearHighlight: hideHighlight, setStatus,
      onTarget(entry, continuation) {
        if (!progress || progress.expires <= Date.now()) return;
        const node = entry.node;
        const unsafeLink = node instanceof HTMLAnchorElement &&
          (!destination(node.href) || node.hasAttribute("download") || (node.target && node.target !== "_self"));
        const submits = node.matches('input[type="image"],input[type="submit"],button[type="submit"],button[formaction]') ||
          (node instanceof HTMLButtonElement && node.form && node.type !== "button");
        if ((continuation.wait === "click" && (unsafeLink || submits)) ||
            (continuation.wait === "submit" && (!submits || !sameOriginForm(node.form) || node.type !== "submit" ||
              node.hasAttribute("formaction") || node.hasAttribute("formtarget")))) {
          clearProgress();
          setStatus("Энэ алхмыг үргэлжлүүлэхэд нийтэлсэн заавар шаардлагатай.");
          return;
        }
        nextControl = { ...continuation, node, target: entry.target };
        const instruction = continuation.wait === "input" ? "талбарыг бөглөж дуусгана уу." : "дээр дарна уу.";
        const message = `«${continuation.label}» ${instruction}`;
        highlight(node, message);
        setStatus(message);
      },
      async onArrival(handoff) {
        const run = revision;
        const selected = await resumeGuide(handoff);
        if (run !== revision) return;
        if (selected.kind === "workflow") workflow.start(selected);
        else setStatus(selected.error || "Заавар өөрчлөгдсөн байна. Дахин асууна уу.");
      },
    });
    const acknowledge = element("button", "Үргэлжлүүлэх");
    acknowledge.type = "button";
    acknowledge.hidden = true;
    panel.append(acknowledge);
    const workflow = createWidgetWorkflow(reader, {
      storageKey: `dap-ui-workflow:${key}`, resumeGuide, openPanel, highlight, hideHighlight, setStatus,
      nextLink, clearNextLink, acknowledge, destination, reportWorkflow,
    });
    function navigate() {
      const next = currentRoute();
      if (route === next) return;
      route = next;
      revision++;
      credentialForm = undefined;
      activeError = null;
      hideHighlight();
    }
    function screenSignature() {
      return JSON.stringify([reader.currentPage(), screenControls(reader).map(({ target, node, label }) =>
        [label, target.role, target.inDialog, node.getAttribute("aria-expanded"), node.getAttribute("aria-selected"),
          node.closest("details")?.open])]);
    }

    function advance(event, wait) {
      const step = nextControl;
      if (!progress || progress.expires <= Date.now() || !step || step.wait !== wait ||
          !event.isTrusted || !step.node.contains(event.target) || reader.resolve(step.target).node !== step.node) return;
      if (wait === "input" && invalidField(step.node)) {
        setStatus("Талбарын мэдээллээ шалгаад дуусгана уу.");
        return;
      }
      if (wait === "click") beforeScreen = screenSignature();
      nextControl = undefined;
      hideHighlight();
      const { id, label } = step;
      saveProgress({ ...progress, completed: [...progress.completed, { id, label, wait }],
        waiting: { after: Date.now() + 400, until: Date.now() + 10_000 } });
      setStatus("Дараагийн алхмыг шалгаж байна…");
    }

    async function refreshProgress() {
      const active = progress;
      if (!active) return;
      if (active.expires <= Date.now()) {
        clearProgress();
        hideHighlight();
        setStatus("Зааврын хугацаа дууслаа. Дахин асууна уу.");
        return;
      }
      if (!active.waiting || Date.now() < active.waiting.after) return;
      if (beforeScreen !== undefined && beforeScreen === screenSignature() &&
          !(passwordChangeQuestion(active.query) && passwordChangeForm())) {
        if (Date.now() < active.waiting.until) return;
        clearProgress();
        setStatus("Дараагийн дэлгэц нээгдсэн эсэхийг баталгаажуулж чадсангүй.");
        return;
      }
      beforeScreen = undefined;
      saveProgress({ query: active.query, completed: active.completed, expires: active.expires });
      openPanel();
      try {
        const result = await runGuide(active.query, "screen", undefined, undefined, undefined, progress);
        if (!result || result.kind === "route" || result.kind === "workflow") return;
        setStatus(result.message || result.error || "Үлдсэн үйлдлийг баталгаажуулах нийтэлсэн заавар эсвэл дэлгэцийн мэдээлэл хэрэгтэй.");
      } catch {
        clearProgress();
        setStatus("Дараагийн алхмыг авч чадсангүй. Дахин асууна уу.");
      }
    }
    document.addEventListener("click", event => {
      const target = event.target;
      if (!(target instanceof Element) || host.contains(target)) return;
      lastInteraction = { target, at: Date.now() };
      if (!mapped.click(event) && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
        advance(event, "click");
      }
    }, true);
    document.addEventListener("change", event => {
      if (event.isTrusted && credentialForm && event.target.form === credentialForm && event.target.type === "password") {
        showCredentialStep();
        return;
      }
      advance(event, "input");
    }, true);
    document.addEventListener("submit", event => {
      const matchesCredentialForm = credentialForm && event.target === credentialForm;
      const matchesGuidedSubmit = nextControl?.wait === "submit" && event.submitter === nextControl.node &&
        event.target === nextControl.node.form;
      if (!event.isTrusted || (!matchesCredentialForm && !matchesGuidedSubmit)) return;
      credentialForm = undefined;
      clearProgress();
      hideHighlight();
      setStatus("Хүсэлтийг вебд илгээлээ. Үр дүнг вебийн мэдэгдлээс шалгана уу.");
    }, true);
    document.addEventListener("focusout", event => {
      if (event.target instanceof Element && !host.contains(event.target)) {
        lastInteraction = { target: event.target, at: Date.now() };
      }
    }, true);
    document.addEventListener("invalid", event => {
      if (event.target instanceof HTMLElement && reader.available(event.target) && !activeError) {
        activeError = event.target;
        highlight(activeError, activeError.validity?.valueMissing ? "Энэ талбарыг бөглөнө үү." : "Энэ талбарын мэдээллээ шалгана уу.", true);
      }
    }, true);
    document.addEventListener("input", () => {
      if (activeError && !invalidField(activeError)) {
        activeError = null;
        if (highlighted?.error) hideHighlight();
      }
    }, true);
    new MutationObserver(records => {
      const changes = records.filter(record => !host.contains(record.target));
      if (!changes.length) return;
      navigate();
      placeHighlight();
      if (activeError && (!activeError.isConnected || !invalidField(activeError))) activeError = null;
      const form = lastInteraction?.target.closest("form");
      if (!activeError && !highlighted && lastInteraction && Date.now() - lastInteraction.at < 4000) {
        const changed = changes.find(record => record.attributeName === "aria-invalid" && record.target instanceof HTMLElement &&
          reader.available(record.target) && invalidField(record.target) &&
          (record.target === lastInteraction.target || (form && form.contains(record.target))));
        if (changed) {
          activeError = changed.target;
          highlight(activeError, "Энэ талбарын мэдээллээ шалгана уу.", true);
        }
      }
      workflow.refresh();
      void mapped.refresh(true);
    }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true,
      attributeFilter: ["aria-invalid", "aria-expanded", "aria-selected", "aria-label", "aria-labelledby",
        "href", "open", "hidden", "disabled", "class", "aria-hidden", "data-ai-id", "data-ai-private", "data-ai-ignore", "data-ai-redact"] });
    addEventListener("scroll", placeHighlight, true);
    addEventListener("resize", placeHighlight);
    addEventListener("hashchange", navigate);
    addEventListener("popstate", navigate);
    setInterval(() => {
      navigate();
      placeHighlight();
      workflow.refresh();
      void mapped.refresh();
      void refreshProgress();
    }, 400);
    script.addEventListener("dap:highlight-target", event => {
      const resolved = reader.resolve(event.detail);
      revision++;
      clearProgress();
      credentialForm = undefined;
      clearNextLink();
      mapped.cancel();
      workflow.cancel();
      if (resolved.status === "found") {
        highlight(resolved.node, "Тохирох элемент энд байна.");
      }
      script.dispatchEvent(new CustomEvent("dap:target-result", { detail: resolved.status }));
    });
    async function runGuide(query, presentation, context, choice, previousQuestion, active) {
      if (!active) {
        clearProgress();
        credentialForm = undefined;
      }
      const run = ++revision;
      const page = reader.currentPage();
      mapped.cancel();
      workflow.cancel();
      if (passwordChangeQuestion(context?.question ?? query)) {
        const form = passwordChangeForm();
        if (form) {
          clearProgress();
          credentialForm = form;
          showCredentialStep();
          return { kind: "route" };
        }
      }
      if (!page || !globalThis.crypto?.subtle) return choice
        ? { error: "Дэлгэц өөрчлөгдлөө. Одоогийн хуудаснаас дахин асууна уу." }
        : ask(query, context?.question ?? previousQuestion);
      const hash = async value => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))),
        byte => byte.toString(16).padStart(2, "0")).join("");
      const title = safeLabel(document.querySelector("[data-ai-page-label]")?.getAttribute("data-ai-page-label"));
      const controls = await Promise.all(screenControls(reader).map(async ({ target, node, label }) => ({
        id: await hash(JSON.stringify([target.page, target.section, target.role, target.name, target.marker])),
        label, section: safeLabel(target.guideSection), role: target.role, marker: target.marker,
        ...(target.inDialog ? { inDialog: true } : {}),
        ...(invalidField(node) ? { invalid: true } : {}),
        ...(node.matches("[required],[aria-required=true]") ? { required: true } : {}),
      })));
      const result = await requestGuide("/ui-guide", {
        query, page: await hash(page), title, controls, stateTransitions: true, conversation: true,
        presentation, context, choice, previousQuestion, progressive: true, guidedReplies: true, completed: active?.completed,
      });
      const screenResult = ["route", "workflow", "offer", "overview"].includes(result.kind) || result.choices?.length;
      if (active && active !== progress) return;
      if (screenResult && (run !== revision || reader.currentPage() !== page)) {
        clearProgress();
        setStatus("Дэлгэц өөрчлөгдлөө. Одоогийн хуудаснаас дахин асууна уу.");
        return;
      }
      if (result.kind === "route" && result.continuation) {
        saveProgress(active ?? { query: context?.question ?? query, completed: [], expires: Date.now() + progressLifetime });
      } else {
        clearProgress();
      }
      if (result.kind === "workflow" && result.entry) {
        await mapped.start({ kind: "route", steps: result.entry, handoff: { guideId: result.id, version: result.version } });
      } else if (result.kind === "workflow") workflow.start(result);
      else if (result.kind === "route") await mapped.start(result);
      return result;
    }
    return runGuide;
  }

  async function mount() {
    let session = await bootstrap();
    if (!session) {
      active.delete(key);
      return;
    }

    const host = element("div", undefined, { position: "fixed", right: "20px", bottom: "20px", zIndex: "2147483000" });
    const root = host.attachShadow({ mode: "open" });
    const buttonStyle = {
      background: "#145c55", color: "#fff", border: "1px solid #fff", borderRadius: "10px", cursor: "pointer",
      padding: "10px 15px", font: "600 14px system-ui",
    };
    const launcher = element("button", session.name, {
      ...buttonStyle, maxWidth: "min(300px, calc(100vw - 40px))", overflowWrap: "anywhere",
    });
    launcher.type = "button";
    launcher.setAttribute("aria-expanded", "false");
    launcher.setAttribute("aria-controls", "dap-agent-panel");
    const panel = element("section", undefined, {
      position: "absolute", right: "0", bottom: "calc(100% + 8px)", width: "min(360px, calc(100vw - 40px))",
      maxHeight: "calc(100dvh - 100px)", overflowY: "auto", boxSizing: "border-box", padding: "15px",
      border: "1px solid #dce3eb", background: "#fff", borderRadius: "10px", color: "#1b2736",
      boxShadow: "0 6px 20px #1b273633", font: "14px system-ui", overflowWrap: "anywhere",
    });
    panel.id = "dap-agent-panel";
    panel.setAttribute("aria-labelledby", "dap-agent-title");
    panel.hidden = true;
    const heading = element("strong", session.name);
    heading.id = "dap-agent-title";
    const conversation = element("div", undefined, { maxHeight: "min(280px, 40dvh)", overflowY: "auto" });
    conversation.setAttribute("role", "log");
    conversation.setAttribute("aria-label", "Асуулт, хариулт");
    const form = element("form", undefined, { marginTop: "12px" });
    const label = element("label", "Асуултаа бичнэ үү");
    label.htmlFor = "dap-agent-question";
    const input = element("textarea", undefined, {
      boxSizing: "border-box", width: "100%", padding: "8px", font: "inherit",
      backgroundColor: "#fff", color: "#172536", border: "1px solid #dce3eb",
      borderRadius: "6px", resize: "vertical", margin: "4px 0 8px",
    });
    input.id = "dap-agent-question";
    input.rows = 2;
    input.maxLength = 500;
    const submit = element("button", "Илгээх", buttonStyle);
    submit.type = "submit";
    const status = element("p", undefined, { margin: "8px 0 0", color: "#435465" });
    status.setAttribute("role", "status");
    const uiHelp = element("button", "Дэлгэц дээр заах", {
      ...buttonStyle, marginLeft: "6px", background: "#fff", color: "#145c55", borderColor: "#145c55",
    });
    uiHelp.type = "submit";
    form.append(label, input, submit, uiHelp, status);
    const suggestions = element("div", undefined, { display: "grid", gap: "6px", marginTop: "6px" });
    panel.append(heading, conversation, form, suggestions);

    function showReply(question, { text, sources }) {
      const exchange = element("div");
      exchange.append(
        element("p", question, { background: "#eef3f5", padding: "8px", borderRadius: "6px", whiteSpace: "pre-wrap" }),
        element("p", text, { whiteSpace: "pre-wrap" }),
      );
      if (sources?.length) {
        const list = element("ul", undefined, { marginTop: "4px", paddingLeft: "20px" });
        for (const source of sources) list.append(element("li", source));
        exchange.append(element("strong", "Эх сурвалж"), list);
      }
      conversation.append(exchange);
      conversation.scrollTop = conversation.scrollHeight;
    }

    async function send(path, payload) {
      const post = () => request(path, {
        method: "POST",
        headers: { Authorization: `Bearer ${session.session}`, "Content-Type": "application/json" },
        keepalive: path === "/ui-route-feedback", body: JSON.stringify(payload),
      });
      let response = await post();
      if (response.status === 401) {
        const refreshed = await bootstrap();
        if (refreshed) {
          session = refreshed;
          heading.textContent = session.name;
          launcher.textContent = session.name;
          response = await post();
        }
      }
      return response;
    }

    async function requestGuide(path, payload) {
      try {
        const endpoint = session.roleEndpoint;
        let roleToken;
        if (typeof endpoint === "string" && /^\/(?!\/)[A-Za-z0-9._~/-]{1,159}$/u.test(endpoint)) {
          try {
            const response = await fetch(endpoint, { credentials: "same-origin", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(3000) });
            const role = response.ok ? await response.json() : null;
            if (typeof role?.token === "string" && role.token.length <= 1500) roleToken = role.token;
          } catch { /* Public guidance is available without verified role evidence. */ }
        }
        const response = await send(path, { ...payload, ...(roleToken ? { roleToken } : {}) });
        return response.ok ? await response.json() : { error: statusMessage(response.status) };
      } catch {
        return { error: "Сервертэй холбогдож чадсангүй. Дахин оролдоно уу." };
      }
    }

    async function ask(query, previousQuestion) {
      const response = await send("/ask", { query, previousQuestion, conversation: true });
      return response.ok ? response.json() : { error: statusMessage(response.status) };
    }

    const resumeGuide = payload => requestGuide("/ui-guide/resume", payload);

    async function report(feedback) {
      try { await send("/ui-route-feedback", feedback); }
      catch { /* Feedback cannot interrupt visible guidance. */ }
    }

    async function reportWorkflow(walkthroughId, runId, event) {
      try { await send("/events", { walkthroughId, runId, event }); }
      catch { /* Feedback cannot interrupt visible guidance. */ }
    }

    function openPanel() {
      panel.hidden = false;
      launcher.setAttribute("aria-expanded", "true");
    }
    const guide = createPageGuide(host, root, panel, requestGuide, ask, resumeGuide, report, reportWorkflow, message => { status.textContent = message; }, openPanel);

    let pending = false;
    let clarification;
    let previousQuestion;
    function offer(item, action, label = item.title) {
      const button = element("button", label, buttonStyle);
      button.type = "button";
      button.addEventListener("click", action);
      suggestions.append(button);
    }

    async function submitQuestion(query, presentation, choice, context = clarification) {
      if (pending) return;
      if (!query || query.length > 500) {
        status.textContent = invalidQuestion;
        return;
      }
      pending = true;
      clarification = undefined;
      suggestions.replaceChildren();
      submit.disabled = uiHelp.disabled = true;
      input.readOnly = true;
      status.textContent = "Хариулт бэлдэж байна…";
      try {
        const result = await guide(query, presentation, context, choice, previousQuestion);
        if (!result) return;
        if (result.error) {
          status.textContent = result.error;
          return;
        }
        if (!choice) previousQuestion = query;
        if (result.kind === "route" || result.kind === "workflow") {
          if (result.message) showReply(query, { text: result.message });
          input.value = "";
          return;
        }
        if (result.kind === "answer") {
          const sources = Array.isArray(result.sources)
            ? result.sources.map(source => source?.title).filter(title => typeof title === "string")
            : [];
          showReply(query, { text: result.answer, sources });
          status.textContent = "";
          input.value = "";
          return;
        }
        if (result.kind === "overview") {
          const items = result.items.filter(item => item?.title);
          showReply(query, { text: items.length
            ? items.map(item => item.description ? item.title + " — " + item.description : item.title).join("\n")
            : "Энэ дэлгэцэд одоогоор нийтэлсэн заавар алга." });
          for (const item of items) offer(item, () => void submitQuestion(item.title, "screen", item.id, null));
          status.textContent = "";
          input.value = "";
          return;
        }
        if (result.kind === "offer" && result.item?.title) {
          const item = result.item;
          showReply(query, { text: result.message || item.description || item.title });
          offer(item, () => void submitQuestion(query, "screen", result.replan ? undefined : item.id, null), "Зааврыг эхлүүлэх");
          status.textContent = "";
          input.value = "";
          return;
        }
        if (result.kind === "clarify") {
          status.textContent = result.message || "Та аль үйлдлийг хийх гэж байна вэ?";
          if (result.choices?.length) {
            const nextContext = { question: context?.question ?? query, ids: result.choices.map(item => item.id) };
            clarification = nextContext;
            for (const item of result.choices) offer(item, () => void submitQuestion(item.title, presentation, item.id, nextContext));
            offer({ title: "Шинэ асуулт" }, () => {
              clarification = undefined;
              previousQuestion = undefined;
              suggestions.replaceChildren();
              status.textContent = "";
              input.focus();
            });
          }
          input.value = "";
          return;
        }
        status.textContent = ({
          ungrounded: "Энэ асуултад хариулах мэдээлэл хүрэлцэхгүй байна. Аль хуудас эсвэл үйлдлийг хэлж байгаагаа тодруулна уу.",
          workflow_unavailable: "Сонгосон заавар өөрчлөгдсөн байна. Дахин асууна уу.",
          route_unavailable: "Одоогийн дэлгэцээс тохирох элемент рүү хүрэх зам олдсонгүй.",
        })[result.reason] || "Ямар хуудас эсвэл үйлдэл дээр тусламж хэрэгтэй байгааг тодруулна уу.";
      } catch {
        status.textContent = "Сервертэй холбогдож чадсангүй. Сүлжээгээ шалгаад дахин оролдоно уу.";
      } finally {
        pending = false;
        submit.disabled = uiHelp.disabled = false;
        input.readOnly = false;
      }
    }
    form.addEventListener("submit", event => {
      event.preventDefault();
      void submitQuestion(input.value.trim(), event.submitter === uiHelp ? "screen" : "text");
    });

    function close() {
      panel.hidden = true;
      launcher.setAttribute("aria-expanded", "false");
      launcher.focus();
    }
    launcher.addEventListener("click", () => {
      if (!panel.hidden) {
        close();
        return;
      }
      openPanel();
      input.focus();
    });
    root.addEventListener("keydown", event => {
      if (event.key === "Escape" && !panel.hidden) {
        event.stopPropagation();
        close();
      }
    });
    root.append(panel, launcher);
    document.body.append(host);
  }

  function start() {
    void mount().catch(() => { active.delete(key); });
  }
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start, { once: true });
})();
