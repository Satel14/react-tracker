import { savedNickname } from "../cookie/store";
import { isAccountIdentifier } from "./playerIdentity";

// When PUBG does not send the player's own record, the answer has the account id
// where the name belongs. The page may know better: from what it showed before,
// or from the favourites.
export const withKnownName = (payload, platform, shown = null) => {
  const info = payload?.platformInfo;
  if (!isAccountIdentifier(info?.platformUserHandle)) return payload;

  const before = shown?.platformInfo;
  const name = [
    before?.platformUserId === info.platformUserId ? before.platformUserHandle : null,
    savedNickname(platform, info.platformUserId),
  ].find((known) => known && !isAccountIdentifier(known));
  // The picture in the answer is made of the letters of the id.
  return name ? { ...payload, platformInfo: { ...info, platformUserHandle: name, avatarUrl: null } } : payload;
};
