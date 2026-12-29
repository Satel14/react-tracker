import React from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import RouterLayout from './router/RouterLayout';
import { BrowserRouter } from 'react-router-dom';
import { languageAt, openLanguage } from './Language/dictionary';

const start = () => {
  const root = createRoot(document.getElementById('root'));
  root.render(
    <React.StrictMode>
      {/* A transition swaps the page after the browser has already restored the
          scroll position, so Back would land in the wrong place. */}
      <BrowserRouter useTransitions={false}>
        <RouterLayout />
      </BrowserRouter>
    </React.StrictMode>
  );
};

// The static page stays up until the first render can be in the right language.
openLanguage(languageAt(window.location.pathname)).then(start);
