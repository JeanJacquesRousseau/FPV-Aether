/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it } from "vitest";
import { GameMenu } from "../../src/ui/gameMenu";

function mountMenu(): void {
  document.body.innerHTML = `
    <section id="menu" class="menu">
      <div class="menu-card">
        <p id="release-summary">DJI FPV · Puerto Plata Malecón · Calm & sunny</p>
      </div>
    </section>
  `;
}

describe("menu keyboard", () => {
  beforeEach(() => mountMenu());

  it("moves with a roving tabindex and opens Options from Enter", () => {
    const menu = new GameMenu(false);
    const start = document.getElementById("fly-button");
    const options = document.getElementById("menu-options-button");
    expect(start?.tabIndex).toBe(0);
    expect(options?.tabIndex).toBe(-1);
    expect(menu.handleKey(new KeyboardEvent("keydown", { key: "ArrowDown" }))).toBe(true);
    expect(options?.classList.contains("menu-focus")).toBe(true);
    expect(options?.tabIndex).toBe(0);
    expect(start?.tabIndex).toBe(-1);
    menu.handleKey(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(menu.current()).toBe("options");
  });

  it("returns from Options to the home screen on Escape", () => {
    const menu = new GameMenu(false);
    menu.show("options");
    expect(menu.handleKey(new KeyboardEvent("keydown", { key: "Escape" }))).toBe(true);
    expect(menu.current()).toBe("root");
    expect(document.getElementById("fly-button")?.classList.contains("menu-focus")).toBe(true);
  });
});
