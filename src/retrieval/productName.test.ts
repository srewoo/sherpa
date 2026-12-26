import { describe, expect, it } from "vitest";
import { productName, withoutProductName } from "./productName.js";

describe("productName", () => {
  it.each([
    ["help.gong.io", "gong"],
    ["mindtickle.com", "mindtickle"],
    ["acme.zendesk.com", "acme"],
    ["docs.acme.co.uk", "acme"],
    ["help.ibm.com", "ibm"],
    ["localhost", undefined],
    ["127.0.0.1", undefined],
  ])("%s → %s", (host, expected) => {
    expect(productName(host)).toBe(expected);
  });
});

describe("withoutProductName", () => {
  it("drops the name in any case, and its possessive", () => {
    expect(withoutProductName("export calls from Gong", "gong")).toBe("export calls from");
    expect(withoutProductName("what are gong's recording settings", "gong")).toBe("what are recording settings");
  });

  it("leaves words that merely contain it", () => {
    expect(withoutProductName("install the gong-bot in gongs", "gong")).toBe("install the gong-bot in gongs");
  });

  it("keeps it when nothing else would be left to search for", () => {
    expect(withoutProductName("what is Gong?", "gong")).toBe("what is Gong?");
  });

  it("changes nothing when the name is unknown", () => {
    expect(withoutProductName("export calls", undefined)).toBe("export calls");
  });
});
