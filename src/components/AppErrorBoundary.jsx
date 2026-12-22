import { checkedWrite } from '../utils/checkedWrite';
import React from 'react';
import { API, sendClientError } from '../api';
import { clearPrivateBrowserStorage } from '../features/app-shell/privateBrowserStorage';

const clearStroykaClientCaches = async () => {
  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(keys.filter((key) => key.startsWith('stroyka-')).map((key) => window.caches.delete(key)));
    }
  } catch (_e) {}

  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((registration) => registration.unregister().catch(() => false)));
    }
  } catch (_e) {}
};

export default class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidUpdate(prevProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  componentDidCatch(error, errorInfo) {
    console.error('Stroyka app render error:', error, errorInfo);
    sendClientError({
      type: error?.name || 'ReactRenderError',
      message: error?.message || 'React render error',
      stack: [
        error?.stack || '',
        errorInfo?.componentStack ? `Component stack:${errorInfo.componentStack}` : '',
      ].filter(Boolean).join('\n'),
    });
  }

  handleRefresh = async () => {
    await clearStroykaClientCaches();
    window.location.reload();
  };

  handleLogout = async () => {
    if (typeof this.props.onLogout === 'function') {
      try { await this.props.onLogout(); } catch (_error) {}
      return;
    }
    try {
      clearPrivateBrowserStorage();
      localStorage.removeItem('authToken');
      localStorage.removeItem('user');
    } catch (_error) {}
    try {
      await checkedWrite(API + '/logout', { method: 'POST', credentials: 'include' });
    } catch (_error) {}
    try { window.location.reload(); } catch (_error) {}
  };

  render() {
    if (!this.state.error) return this.props.children;

    const message = this.state.error?.message || 'Неизвестная ошибка приложения';

    return (
      <div className="safe-page" style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#070d1d',
        color: '#f8fafc',
        '--safe-pad-top': '20px',
        '--safe-pad-x': '20px',
        '--safe-pad-bottom': '20px',
      }}>
        <div style={{
          width: '100%',
          maxWidth: 520,
          border: '1px solid #334155',
          borderRadius: 24,
          background: '#0f172a',
          padding: 24,
          boxShadow: '0 24px 80px rgba(0,0,0,.35)',
        }}>
          <div style={{fontSize: 28, fontWeight: 900, marginBottom: 12}}>Не удалось открыть этот экран</div>
          <div style={{fontSize: 17, color: '#cbd5e1', lineHeight: 1.5, marginBottom: 16}}>
            В интерфейсе произошла ошибка. Мы сохранили её для проверки. Попробуйте обновить страницу.
          </div>
          <div style={{
            border: '1px solid #7f1d1d',
            borderRadius: 14,
            background: '#2a1020',
            color: '#fecaca',
            padding: '12px 14px',
            marginBottom: 18,
            wordBreak: 'break-word',
          }}>
            {message}
          </div>
          <div style={{ display: 'grid', gap: 10 }}>
            <button
              type="button"
              onClick={this.handleRefresh}
              style={{
                width: '100%',
                border: 0,
                borderRadius: 16,
                background: '#f97316',
                color: '#fff',
                fontSize: 18,
                fontWeight: 900,
                padding: '16px 18px',
                cursor: 'pointer',
              }}
            >
              Обновить приложение
            </button>
            <button
              type="button"
              onClick={this.handleLogout}
              style={{
                width: '100%',
                borderRadius: 16,
                border: '1px solid #fecaca',
                background: '#fff',
                color: '#991b1b',
                fontSize: 18,
                fontWeight: 800,
                padding: '16px 18px',
                cursor: 'pointer',
              }}
            >
              Выйти
            </button>
          </div>
        </div>
      </div>
    );
  }
}
