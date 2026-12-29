import { beforeEach, describe, expect, it, vi } from "vitest";
import { withKnownName } from "./knownName";
import { savedNickname } from "../cookie/store";

vi.mock("../cookie/store", () => ({ savedNickname: vi.fn(() => null) }));

const ID = `account.${"a".repeat(32)}`;
const answer = (platformUserHandle, platformUserId = ID) => ({ platformInfo: { platformUserId, platformUserHandle }, season: null });

beforeEach(() => { savedNickname.mockReset().mockReturnValue(null); });

describe("a name PUBG did not send", () => {
  it("is the one the page showed for this account, else the saved one", () => {
    savedNickname.mockReturnValue("Saved");
    expect(withKnownName(answer(ID), "steam", answer("Neo")).platformInfo).toMatchObject({ platformUserHandle: "Neo", avatarUrl: null });
    expect(withKnownName(answer(ID), "steam", answer("Other", `account.${"b".repeat(32)}`)).platformInfo.platformUserHandle).toBe("Saved");
    expect(savedNickname).toHaveBeenCalledWith("steam", ID);
  });

  it("is not made up", () => {
    savedNickname.mockReturnValue(ID);
    expect(withKnownName(answer(ID), "steam", answer(ID)).platformInfo.platformUserHandle).toBe(ID);
    expect(withKnownName(null, "steam")).toBeNull();
  });

  it("never replaces one PUBG did send", () => {
    savedNickname.mockReturnValue("OldName");
    const sent = answer("NewName");
    expect(withKnownName(sent, "steam", answer("OldName"))).toBe(sent);
  });
});
