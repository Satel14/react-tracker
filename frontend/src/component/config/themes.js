import { readStoredItem } from "../../helpers/browserStorage";

const themes = {
  brown: "#f8ccaf",
  green: "#77f6a7",
  blue: "#00d8d3",
  orange: "#ffbe29",
  red: "#f73b5d",
}

export const DEFAULT_THEME = "green";

export const savedTheme = () => {
  const saved = readStoredItem("theme");
  return saved && themes[saved] ? saved : DEFAULT_THEME;
};

export default themes;
