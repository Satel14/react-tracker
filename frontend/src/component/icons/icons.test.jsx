import React from "react";
import { render, screen } from "@testing-library/react";
import KakaoIcon from "./KakaoIcon";
import PlaystationIcon from "./PlaystaionIcon";
import StadiaIcon from "./StadiaIcon";
import SteamIcon from "./SteamIcon";
import XboxIcon from "./XboxIcon";

// Every visitor of the home page sees these five, so none may be fetched from
// somebody else's server.
test.each([
  ["Steam", SteamIcon],
  ["Xbox", XboxIcon],
  ["PlayStation", PlaystationIcon],
  ["Kakao", KakaoIcon],
  ["Stadia", StadiaIcon],
])("the %s mark is drawn by the page itself", (name, Icon) => {
  const { container } = render(<Icon />);
  const mark = screen.getByRole("img", { name });
  expect(mark.tagName).toBe("svg");
  expect(mark).toHaveAttribute("fill", "currentColor");
  expect(container.innerHTML).not.toMatch(/(src|href)=|url\(/);
});
