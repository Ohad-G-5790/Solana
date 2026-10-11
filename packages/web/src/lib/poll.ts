/**
 * setInterval for chain reads, but only while the page is in view: a tab in
 * the background asks the public RPC nothing, and catches up the moment it is
 * looked at again. Returns the stop function.
 */
export function pollVisible(fn: () => void, ms: number): () => void {
  let last = Date.now();
  const run = () => {
    last = Date.now();
    fn();
  };
  const t = setInterval(() => {
    if (typeof document === "undefined" || !document.hidden) run();
  }, ms);
  const onVisible = () => {
    if (!document.hidden && Date.now() - last >= ms) run();
  };
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    clearInterval(t);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
