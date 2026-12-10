/* Hallmark · macrostructure: Workbench · theme: Acorn-Blue · tone: utilitarian
 * disciplines: honest-copy · locked-tokens · mobile-responsive · typography-purity
 * states: default · hover · focus · active · disabled
 */

import React from 'react';
import { ROLE_SIDEBAR_MENUS } from './Sidebar';

export function Header({
    activeTab,
    user,
    scopeCode,
    onRefresh,
    lastRefresh,
    onSelectTab,
    onLogout,
    onGlobalDashboardLocked,
    activeProject = null,
    isAtRisk = false
}) {
    /* Menu bisa berada di dalam sub-menu (children). Tanpa resolusi ini,
       tab anak tidak ditemukan dan header jatuh ke menu pertama
       (Global Dashboard) sehingga judul halaman jadi salah. */
    const findCurrentMenu = () => {
        const top = ROLE_SIDEBAR_MENUS.find((m) => m.id === activeTab);
        if (top) return { menu: top, parent: null };
        const parent = ROLE_SIDEBAR_MENUS.find(
            (m) => Array.isArray(m.children) && m.children.some((c) => c.id === activeTab)
        );
        if (parent) {
            return { menu: parent.children.find((c) => c.id === activeTab), parent };
        }
        return { menu: ROLE_SIDEBAR_MENUS[0], parent: null };
    };

    const { menu: currentMenu, parent: parentMenu } = findCurrentMenu();

    return (
        <div className="page-title-container mb-4">
            <div className="row">
                {/* Title & Breadcrumbs Asli Acorn */}
                <div className="col" style={{ minWidth: 0 }}>
                    <h1 className="mb-0 pb-0 display-4" id="title">
                        {currentMenu.label}
                    </h1>
                    <nav className="breadcrumb-container d-inline-block" aria-label="breadcrumb">
                        <ul className="breadcrumb pt-0 mb-0 flex-wrap flex-md-nowrap">
                            <li className="breadcrumb-item flex-shrink-0">
                                <a
                                    href="#overview"
                                    onClick={(e) => {
                                        e.preventDefault();
                                        if (onSelectTab) onSelectTab('overview');
                                    }}
                                >
                                    PCM Piping{activeProject?.job_no ? ` ${activeProject.job_no}` : ''}
                                </a>
                            </li>
                            {parentMenu && (
                                <li className="breadcrumb-item flex-shrink-0">
                                    {parentMenu.label}
                                </li>
                            )}
                            <li className="breadcrumb-item active" aria-current="page" style={{ minWidth: 0 }}>
                                {currentMenu.desc}
                            </li>
                        </ul>
                    </nav>
                </div>

                {/* Top Action: Reload Button (Hanya icon tanpa garis pinggir) */}
                <div className="col-auto d-flex align-items-start align-items-md-center justify-content-end">
                    <button
                        type="button"
                        onClick={onRefresh}
                        className="pcm-reload-btn"
                        title={lastRefresh ? `Terakhir update: ${lastRefresh}` : 'Muat data terbaru'}
                        aria-label="Refresh Data"
                    >
                        <svg
                            viewBox="0 0 24 24"
                            width="22"
                            height="22"
                            fill="none"
                            stroke="#000000"
                            strokeWidth="2.4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                        >
                            <path d="M23 4v6h-6M1 20v-6h6M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
                        </svg>
                    </button>
                </div>
            </div>
        </div>
    );
}
