import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import './styles/safeArea.css';
import App from './App';
import AppErrorBoundary from './components/AppErrorBoundary';
import reportWebVitals from './reportWebVitals';
import { registerServiceWorker } from './registerServiceWorker';
import { installClientErrorLogging } from './api';
import { installInlineDialogs } from './utils/inlineDialogs';
import ActionDialogHost from './components/common/ActionDialogHost';
import EmailQuotePage from './features/supply/EmailQuotePage';

const emailQuote = new URLSearchParams(window.location.search).get('rfq') === '1';
const emailQuoteToken = emailQuote ? window.location.hash.slice(1) : '';
if (emailQuote) {
  window.history.replaceState(window.history.state, '', window.location.pathname + '?rfq=1');
} else {
  installClientErrorLogging();
  installInlineDialogs();
}
const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <AppErrorBoundary resetKey="root">
      {emailQuote ? <EmailQuotePage token={emailQuoteToken} /> : <><App /><ActionDialogHost /></>}
    </AppErrorBoundary>
  </React.StrictMode>
);

// If you want to start measuring performance in your app, pass a function
// to log results (for example: reportWebVitals(console.log))
// or send to an analytics endpoint. Learn more: https://bit.ly/CRA-vitals
reportWebVitals();
registerServiceWorker();
