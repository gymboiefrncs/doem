type PageView = (referrer?: string) => void;

export const trackPageViews = (pageView: PageView) => {
  let lastPath: string | null = null;
  let lastUrl: string | null = null;

  const record = () => {
    const path = window.location.pathname + window.location.search;

    if (path === lastPath) return; // dont record if same page, or only the #hash changed

    pageView(lastUrl ?? undefined);

    lastPath = path;
    lastUrl = window.location.href;
  };

  // let a framework update the title after it changes the URL
  const schedule = () => setTimeout(record, 0);

  const originalPushState = history.pushState;
  const patchedPushState: typeof history.pushState = (...args) => {
    originalPushState.apply(history, args);
    schedule();
  };

  history.pushState = patchedPushState;
  window.addEventListener("popstate", schedule);

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", record, { once: true });
  } else {
    record();
  }

  return () => {
    if (history.pushState === patchedPushState) history.pushState = originalPushState;
    window.removeEventListener("popstate", schedule);
    document.removeEventListener("DOMContentLoaded", record);
  };
};
