// Light, dark, or whatever the device uses. chat.html applies the same choice before the first paint.
const KEY = "nexaai_theme";
const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
let unsaved = null; // The choice, if it could not be stored

export const getTheme = () => {
  if (unsaved) return unsaved;
  try {
    return localStorage.getItem(KEY) || "system";
  } catch {
    return "system";
  }
};

const apply = (choice) => {
  const dark = choice === "dark" || (choice !== "light" && systemDark.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
};

export const setTheme = (choice) => {
  try {
    localStorage.setItem(KEY, choice);
    unsaved = null;
  } catch {
    unsaved = choice; // Storage is blocked: the choice lasts until the page is closed
  }
  apply(choice);
};

systemDark.addEventListener("change", () => apply(getTheme()));
