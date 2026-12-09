/* Hallmark · macrostructure: Threshold · theme: Acorn-Blue · tone: utilitarian
 * disciplines: honest-copy · locked-tokens · typography-purity · real-states
 * states: default · hover · focus · active · disabled · error · loading
 *
 * A plain sign-in form: email, password, submit. Nothing else. The previous
 * role-picker grid was removed because the API authenticates by credential
 * alone, so picking a card only pre-filled fields the user then had to confirm.
 *
 * Exception: when the server runs with APP_ENV=local, app.blade.php exposes
 * window.PCM_DEMO_ACCOUNTS and each demo role gets a one-click login button.
 * Outside local the list is absent and the section does not render.
 */

import { PipingMark } from './PipingLogo';
import React, { useState } from 'react';
import { api } from '../api';

export function LoginModal({ onLoginSuccess }) {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [demoEmail, setDemoEmail] = useState('');
    const demoAccounts = Array.isArray(window.PCM_DEMO_ACCOUNTS) ? window.PCM_DEMO_ACCOUNTS : [];

    const signIn = async (loginEmail, loginPassword) => {
        setError('');
        setLoading(true);
        try {
            await api.login(loginEmail, loginPassword);
            if (onLoginSuccess) onLoginSuccess();
        } catch (err) {
            setError(err.message || 'Login gagal. Periksa kembali email dan password.');
        } finally {
            setLoading(false);
            setDemoEmail('');
        }
    };

    const handleSubmit = (e) => {
        e.preventDefault();
        signIn(email, password);
    };

    const handleDemoLogin = (account) => {
        setEmail(account.email);
        setPassword(window.PCM_DEMO_PASSWORD || '');
        setDemoEmail(account.email);
        signIn(account.email, window.PCM_DEMO_PASSWORD || '');
    };

    return (
        <div className="pcm-login">
            {/* A plain div, not <main>: the theme pads every main element by the
                sidebar width, which this page does not have. */}
            <div className="pcm-login__panel" role="main">
                <header className="pcm-login__brand">
                    <span className="pcm-login__mark" aria-hidden="true"><PipingMark size={30} hollow="#1e3a8a" /></span>
                    <span className="pcm-login__brand-text">
                        <strong>PCM Piping Suite</strong>
                        <span>Piping Construction Management</span>
                    </span>
                </header>

                <h1 className="pcm-login__title">Masuk</h1>
                <p className="pcm-login__lede">Gunakan email dan password akun proyek Anda.</p>

                {error && (
                    <div className="alert alert-danger pcm-login__alert" role="alert">
                        {error}
                    </div>
                )}

                <form onSubmit={handleSubmit} className="pcm-login__form">
                    <div className="mb-3">
                        <label className="form-label pcm-login__label" htmlFor="pcm-login-email">
                            Email
                        </label>
                        <input
                            id="pcm-login-email"
                            type="email"
                            className="form-control form-control-lg"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            placeholder="nama@pcm.local"
                            autoComplete="username"
                            autoFocus
                            required
                        />
                    </div>

                    <div className="mb-4">
                        <label className="form-label pcm-login__label" htmlFor="pcm-login-password">
                            Password
                        </label>
                        <input
                            id="pcm-login-password"
                            type="password"
                            className="form-control form-control-lg"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            autoComplete="current-password"
                            required
                        />
                    </div>

                    <button
                        type="submit"
                        className="btn btn-primary btn-lg w-100 pcm-login__submit"
                        disabled={loading}
                    >
                        {loading && !demoEmail ? 'Memproses...' : 'Masuk'}
                    </button>
                </form>

                {demoAccounts.length > 0 && (
                    <section className="pcm-login__demo" aria-labelledby="pcm-login-demo-title">
                        <h2 id="pcm-login-demo-title" className="pcm-login__demo-title">
                            Auto login demo <span>(lokal)</span>
                        </h2>
                        <div className="pcm-login__demo-grid">
                            {demoAccounts.map((account) => (
                                <button
                                    key={account.email}
                                    type="button"
                                    className="btn btn-outline-primary btn-sm pcm-login__demo-btn"
                                    onClick={() => handleDemoLogin(account)}
                                    disabled={loading}
                                    title={account.email}
                                >
                                    {demoEmail === account.email ? 'Memproses...' : account.label}
                                </button>
                            ))}
                        </div>
                    </section>
                )}

                <p className="pcm-login__foot">
                    &copy; 2026 PCM Piping Suite
                </p>
            </div>
        </div>
    );
}
