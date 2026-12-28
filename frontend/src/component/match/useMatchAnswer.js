import { useCallback, useEffect, useRef, useState } from "react";

const NOTHING = { matchKey: null, data: null, failure: null };

// One answer of the match page: asked for when it is first wanted, kept until
// the match changes, and asked for again only by retry().
export const useMatchAnswer = ({ wanted, matchKey, load }) => {
  const [answer, setAnswer] = useState(NOTHING);
  const askedFor = useRef(null);
  // A new function on every render, so it must not be a dependency.
  const loadRef = useRef(load);
  loadRef.current = load;

  const ask = useCallback(() => {
    const settle = (part) => {
      if (askedFor.current === matchKey) setAnswer({ ...NOTHING, matchKey, ...part });
    };
    askedFor.current = matchKey;
    setAnswer(NOTHING);
    loadRef.current().then(
      (response) => settle(response?.data ? { data: response.data } : { failure: response || {} }),
      (error) => settle({ failure: error })
    );
  }, [matchKey]);

  useEffect(() => {
    if (wanted && askedFor.current !== matchKey) ask();
  }, [wanted, matchKey, ask]);

  const { data, failure } = answer.matchKey === matchKey ? answer : NOTHING;
  return { data, failure, retry: ask };
};
