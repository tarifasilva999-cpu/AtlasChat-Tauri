  // Keep the shared UI on its light/dark palette while remembering the Android selection.
  const themeField = $("#settingsTheme");
  const themeGrid = themeField.querySelector(".settings-themes");
  for (const [value, label] of [["oled", "Dark (OLED)"], ["system", "System"]]) {
    const card = themeGrid.firstElementChild.cloneNode(true);
    card.querySelector("input").value = value;
    card.querySelector("input").checked = false;
    card.querySelector(".settings-theme-caption").firstChild.textContent = label + " ";
    card.querySelector(".settings-theme-preview").classList.add("preview-" + value);
    themeGrid.append(card);
  }
  const darkStyle = document.createElement("label");
  darkStyle.className = "system-dark-style";
  darkStyle.innerHTML = 'When Android is dark <select aria-label="System dark theme"><option value="dark">Dark</option><option value="oled">Dark (OLED)</option></select>';
  themeField.append(darkStyle);
  const darkSelect = darkStyle.querySelector("select");
  darkSelect.value = localStorage.getItem("atlas.android.dark") === "oled" ? "oled" : "dark";
  let night = matchMedia("(prefers-color-scheme: dark)").matches;
  let mode = localStorage.getItem("atlas.android.theme") || state.theme || "system";
  function applyAppearance() {
    const resolved = mode === "system" ? (night ? darkSelect.value : "light") : mode;
    document.documentElement.dataset.oled = String(resolved === "oled");
    setTheme(resolved === "light" ? "light" : "dark");
    for (const radio of themeGrid.querySelectorAll("input")) radio.checked = radio.value === mode;
    darkStyle.hidden = mode !== "system";
    localStorage.setItem("atlas.android.theme", mode);
  }
  themeField.addEventListener("change", event => {
    if (event.target === darkSelect) localStorage.setItem("atlas.android.dark", darkSelect.value);
    else mode = event.target.value;
    applyAppearance();
  });
  window.androidNightMode = enabled => {
    night = enabled;
    if (mode === "system") applyAppearance();
  };
  applyAppearance();
  $("#modelPickerTrigger").addEventListener("mousedown", event => event.preventDefault());
