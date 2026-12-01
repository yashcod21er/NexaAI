// Logo marks the user can choose between, and how the choice is stored
export const LOGO_VARIANTS = {
  prism: { id: "prism", name: "Fold" },
  loop: { id: "loop", name: "Loop" },
  hex: { id: "hex", name: "Hex" },
  minimal: { id: "minimal", name: "Monogram" },
};

export const DEFAULT_LOGO_VARIANT = "prism";
export const LOGO_CHANGE_EVENT = "nexaai_logo_change";

const STORAGE_KEY = "nexaai_logo_variant";

export const readLogoVariant = () => {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return LOGO_VARIANTS[stored]?.id ?? DEFAULT_LOGO_VARIANT;
  } catch {
    return DEFAULT_LOGO_VARIANT;
  }
};

export const saveLogoVariant = (id) => {
  try {
    localStorage.setItem(STORAGE_KEY, id);
    window.dispatchEvent(new Event(LOGO_CHANGE_EVENT));
  } catch (err) {
    console.warn("Could not save logo preference:", err);
  }
};
