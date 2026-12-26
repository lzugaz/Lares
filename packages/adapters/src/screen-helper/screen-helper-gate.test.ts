import { expect, it } from "vitest";
import type { HostScreenAction } from "../computers/screens/host-screen.js";
import { actionsRisk, stepsNeedTap } from "./screen-helper-gate.js";

it("opens a site after reading the screen only when the person named that very site", () => {
  const needsTap = (asked: string, url: string) =>
    stepsNeedTap([{ kind: "url", url }], { asked, sawScreen: true });
  expect(needsTap("open flix.com for me", "https://www.flix.com/")).toBe(false);
  expect(needsTap("go to https://flix.com/new.", "https://flix.com/new")).toBe(false);
  expect(needsTap("open netflix.com", "https://flix.com/")).toBe(true);
  expect(needsTap("open flix.com.example.org", "https://flix.com/")).toBe(true);
});

it("lets Return run a search, and asks before it can send or run anything else", () => {
  const tree =
    '[1] textfield "Search"\n[2] textfield "Address and search bar"\n[3] textfield "Message"\n[4] button "Play"';
  const risk = (...actions: HostScreenAction[]) => actionsRisk(actions, { app: "chrome", tree });
  const enter: HostScreenAction = { kind: "key", key: "return" };
  const into = (element: number): HostScreenAction => ({ kind: "type", element, text: "cats" });
  expect(risk(into(1), enter)).toBe("run");
  expect(risk(into(2), enter)).not.toBe("run");
  expect(risk(into(3), enter)).not.toBe("run");
  expect(risk(into(1), { kind: "click", element: 4 }, enter)).not.toBe("run");
  expect(risk({ kind: "type", text: "npm install\n" })).toBe("ask");
  // A click there only puts the cursor in the field; one on a button may do anything.
  expect(risk({ kind: "click", element: 3 })).toBe("run");
  expect(risk({ kind: "click", element: 3 }, enter)).not.toBe("run");
  expect(risk({ kind: "click", element: 3, button: "right" })).toBe("judge");
  expect(risk({ kind: "click", element: 4 })).toBe("judge");
  // Nothing says what is at a point, so a model that sees the picture judges it.
  expect(risk({ kind: "click", x: 10, y: 10 })).toBe("judge");
  expect(risk({ kind: "mark", element: 4, label: "Press this" })).toBe("run");
});
