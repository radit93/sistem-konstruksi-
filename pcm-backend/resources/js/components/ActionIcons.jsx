import React from 'react';

/* -------------------------------------------------------------------------
 * Tombol aksi baris tabel (ikon solid penuh warna)
 *
 * Satu gaya seragam untuk kolom Aksi di seluruh modul: tombol ikon solid
 * Edit (#1e3a8a) dan Hapus (#b91c1c) berikon putih agar ringkas dan tegas.
 * ---------------------------------------------------------------------- */

const SVG_PROPS = {
    viewBox: '0 0 24 24',
    width: 15,
    height: 15,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    focusable: 'false',
};

function PencilIcon() {
    return (
        <svg {...SVG_PROPS}>
            <path d="M12 20h9" />
            <path d="M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4 12.5-12.5z" />
        </svg>
    );
}

function TrashIcon() {
    return (
        <svg {...SVG_PROPS}>
            <path d="M3 6h18" />
            <path d="M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2" />
            <path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" />
            <path d="M10 11v6M14 11v6" />
        </svg>
    );
}

function EyeIcon() {
    return (
        <svg {...SVG_PROPS}>
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
            <circle cx="12" cy="12" r="3" />
        </svg>
    );
}

const ACTION_ICONS = {
    edit: PencilIcon,
    delete: TrashIcon,
    view: EyeIcon,
};

function ActionIcon({ kind, styleKind = kind, title, onClick, disabled = false, className = '' }) {
    const Icon = ACTION_ICONS[kind] || PencilIcon;
    return (
        <button
            type="button"
            className={`pcm-icon-action pcm-icon-action--${styleKind}${className ? ` ${className}` : ''}`}
            title={title}
            aria-label={title}
            onClick={onClick}
            disabled={disabled}
        >
            <Icon />
        </button>
    );
}

export function EditAction({ title = 'Ubah', ...props }) {
    return <ActionIcon kind="edit" styleKind="edit" title={title} {...props} />;
}

export function ViewAction({ title = 'Lihat', variant = 'edit', label = '', className = '', ...props }) {
    if (label) {
        return (
            <button
                type="button"
                className={`btn btn-sm fw-semibold d-inline-flex align-items-center gap-2 pcm-btn-file${className ? ` ${className}` : ''}`}
                title={title}
                aria-label={title}
                {...props}
            >
                <EyeIcon />
                <span>{label}</span>
            </button>
        );
    }
    return <ActionIcon kind="view" styleKind={variant === 'ghost' ? 'ghost' : 'edit'} title={title} className={className} {...props} />;
}

export function DeleteAction({ title = 'Hapus', ...props }) {
    return <ActionIcon kind="delete" styleKind="delete" title={title} {...props} />;
}

/* Pembungkus isi sel Aksi: jarak antar tombol sama di semua tabel. */
export function ActionGroup({ children, align = 'center' }) {
    const items = React.Children.toArray(children).filter(Boolean);
    if (items.length === 0) return <span className="pcm-cell-sub">-</span>;
    return <div className={`pcm-icon-actions pcm-icon-actions--${align}`}>{items}</div>;
}
