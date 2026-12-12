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

installClientErrorLogging();
installInlineDialogs();
const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <AppErrorBoundary resetKey="root">
      <App />
      <ActionDialogHost />
    </AppErrorBoundary>
  </React.StrictMode>
);

// If you want to start measuring performance in your app, pass a function
// to log results (for example: reportWebVitals(console.log))
// or send to an analytics endpoint. Learn more: https://bit.ly/CRA-vitals
reportWebVitals();
registerServiceWorker();
