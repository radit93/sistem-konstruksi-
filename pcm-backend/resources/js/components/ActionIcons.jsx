import React from 'react';

/* -------------------------------------------------------------------------
 * Tombol aksi baris tabel (ikon saja)
 *
 * Satu gaya untuk kolom Aksi di semua modul: pensil = ubah, tong sampah =
 * hapus. Teks aksi tetap ada di title (tooltip) dan aria-label, jadi tetap
 * jelas saat disorot dan terbaca pembaca layar. Tidak memakai kelas .btn
 * karena tema Acorn memaksa warna teksnya.
 * ---------------------------------------------------------------------- */

const SVG_PROPS = {
    viewBox: '0 0 24 24',
    width: 16,
    height: 16,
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

function ActionIcon({ kind, title, onClick, disabled = false, className = '' }) {
    return (
        <button
            type="button"
            className={`pcm-icon-action pcm-icon-action--${kind}${className ? ` ${className}` : ''}`}
            title={title}
            aria-label={title}
            onClick={onClick}
            disabled={disabled}
        >
            {kind === 'delete' ? <TrashIcon /> : <PencilIcon />}
        </button>
    );
}

export function EditAction({ title = 'Ubah', ...props }) {
    return <ActionIcon kind="edit" title={title} {...props} />;
}

export function DeleteAction({ title = 'Hapus', ...props }) {
    return <ActionIcon kind="delete" title={title} {...props} />;
}

/* Pembungkus isi sel Aksi: jarak antar tombol sama di semua tabel. */
export function ActionGroup({ children, align = 'center' }) {
    const items = React.Children.toArray(children).filter(Boolean);
    if (items.length === 0) return <span className="pcm-cell-sub">-</span>;
    return <div className={`pcm-icon-actions pcm-icon-actions--${align}`}>{items}</div>;
}
