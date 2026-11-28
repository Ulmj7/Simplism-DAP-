import { DEMO_READY_STATUS, DEMO_SUBMITTED_STATUS } from "./demo-page.mjs";

function element(tag, { id, className, text } = {}) {
  const node = document.createElement(tag);
  if (id) node.id = id;
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(id, text, action) {
  const node = element("button", { id, text });
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

function simulatedPage(guide, step) {
  const page = element("div", { className: "preview-page" });
  page.append(
    element("p", { className: "preview-caption", text: "Загвар хуудас" }),
    element("p", { className: "preview-section", text: guide.section ?? "Худалдан авалтын хүсэлт" }),
  );

  if (!step) {
    page.append(element("p", { className: "preview-result", text: DEMO_SUBMITTED_STATUS }));
    return page;
  }

  if (step.id !== "new") {
    page.append(
      element("p", { className: "preview-field-label", text: guide.fieldLabel }),
      element("p", { className: "preview-sample", text: guide.sampleValue }),
    );
  }
  if (step.id === "submit" && guide.steps.some(({ id }) => id === "review")) {
    page.append(element("p", { className: "preview-result", text: DEMO_READY_STATUS }));
  }
  page.append(element("span", { className: "preview-target", text: step.label }));
  return page;
}

export function openGuidePreview(guide, onClose) {
  const panel = document.getElementById("preview-panel");
  const title = element("h2", { id: "preview-title", text: guide.title });
  title.tabIndex = -1;
  let index = 0;

  function closePreview() {
    panel.hidden = true;
    panel.onkeydown = null;
    panel.replaceChildren();
    onClose();
  }

  const header = element("div", { className: "preview-header" });
  const close = button("preview-close", "×", closePreview);
  close.setAttribute("aria-label", "Урьдчилсан үзэлтийг хаах");
  header.append(title, close);
  const content = element("div", { className: "preview-content" });
  const actions = element("div", { className: "preview-actions" });
  const back = button("preview-back", "Буцах", () => {
    if (index > 0) {
      index--;
      render().focus();
    }
  });
  const next = button("preview-next", "Дараах", () => {
    if (index < guide.steps.length) {
      index++;
      render().focus();
    }
  });
  const done = button("preview-done", "Дуусгах", closePreview);
  actions.append(back, next, done);

  function render() {
    const step = guide.steps[index];
    const heading = step
      ? element("h3", { id: "preview-progress", text: `Алхам ${index + 1} / ${guide.steps.length}` })
      : element("h3", { id: "preview-finish", text: "Урьдчилан үзэж дууслаа" });
    heading.tabIndex = -1;
    const instruction = element("p", {
      id: "preview-instruction",
      text: step?.text ?? "Жишээ хуудсан дээр алхмуудыг дагах бол «Заавар эхлүүлэх» товчийг дарна уу.",
    });
    heading.setAttribute("aria-describedby", instruction.id);
    content.replaceChildren(heading, instruction, simulatedPage(guide, step));
    back.disabled = index === 0;
    next.hidden = !step;
    done.hidden = Boolean(step);
    return heading;
  }

  panel.setAttribute("aria-labelledby", title.id);
  panel.onkeydown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closePreview();
    }
  };
  panel.replaceChildren(header, content, actions);
  render();
  panel.hidden = false;
  title.focus();
}
