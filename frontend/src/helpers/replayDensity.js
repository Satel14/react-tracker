// Browser zoom, or a move to another monitor, changes how many device pixels a CSS
// pixel has and leaves the stage the same size, so no ResizeObserver hears of it.
export const watchDensity = (onChange) => {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  let query = null;
  const stop = () => query?.removeEventListener?.("change", changed);
  const listen = () => {
    // One query matches one density, so it is asked again for every new one.
    query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    query?.addEventListener?.("change", changed);
  };
  function changed() {
    stop();
    listen();
    onChange();
  }
  listen();
  return stop;
};
