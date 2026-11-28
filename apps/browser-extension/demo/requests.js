const form = document.querySelector("form");
document.getElementById("new-request").addEventListener("click", () => {
  form.hidden = false;
  document.getElementById("result").textContent = "";
});
form.addEventListener("submit", event => {
  event.preventDefault();
  form.hidden = true;
  document.getElementById("result").textContent = "Хүсэлт илгээгдлээ.";
});
