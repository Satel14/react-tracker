const FULL_SIZE = /^(.*\/images\/ranks\/opgg)\/([a-z0-9-]+\.webp)$/;

// Badges in lists are drawn at 22-44 px, the full icons are 288 px and seven
// times heavier. Anything that is not one of ours is returned as it came.
export const smallRankIcon = (url) => {
  const match = FULL_SIZE.exec(url || "");
  return match ? `${match[1]}/small/${match[2]}` : url;
};
