const PATIENCE_MS = 4000;

// The build inlines the styles of the static page and lets the full stylesheet
// arrive on its own. React drawing before that shows the app without styles;
// the static page is on screen until then, so the first render can wait.
export const stylesheetReady = () =>
  new Promise((resolve) => {
    const link = document.querySelector('link[as="style"][href^="/assets/"]');
    if (!link || link.sheet) {
      resolve();
      return;
    }
    link.addEventListener("load", () => {
      if (link.sheet) resolve();
    });
    link.addEventListener("error", resolve);
    setTimeout(resolve, PATIENCE_MS);
  });

export default stylesheetReady;
