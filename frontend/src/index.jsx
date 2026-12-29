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
      <BrowserRouter>
        <RouterLayout />
      </BrowserRouter>
    </React.StrictMode>
  );
};

// The static page stays up until the first render can be in the right language.
openLanguage(languageAt(window.location.pathname)).then(start);
