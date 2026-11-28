for (const section of document.querySelectorAll("main > section")) {
  const [open, review, submit] = section.querySelectorAll("button");
  const form = section.querySelector("form");
  const details = form.elements.namedItem("detail");
  const status = section.querySelector('[role="status"]');

  open.addEventListener("click", () => {
    form.hidden = false;
    submit.hidden = true;
    status.textContent = "";
  });

  review.addEventListener("click", () => {
    if (!form.reportValidity()) return;
    submit.hidden = false;
    status.textContent = "Илгээхэд бэлэн.";
  });

  details.addEventListener("input", () => {
    submit.hidden = true;
    status.textContent = "";
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (submit.hidden) return;
    form.hidden = true;
    status.textContent = "Хүсэлт илгээгдлээ.";
  });
}
