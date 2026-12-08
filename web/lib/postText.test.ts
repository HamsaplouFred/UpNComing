import { expect, test } from "bun:test";
import { factName, postText } from "./format";

test("drops t.co links and keeps short posts whole", () => {
  expect(postText("Big news https://t.co/abc123 today")).toBe("Big news today");
});

test("ends a cut post on a whole word", () => {
  const cut = `${"word ".repeat(55)}hal`;
  expect(cut.length).toBe(278);
  expect(postText(cut, 278).endsWith("word…")).toBe(true);
});

test("factName reads an evidence key as words", () => {
  expect(factName("social.x_profile")).toBe("X profile");
  expect(factName("token.mint_authority")).toBe("Mint authority");
});
