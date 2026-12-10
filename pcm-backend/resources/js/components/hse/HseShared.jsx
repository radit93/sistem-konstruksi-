import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, notify } from '../../api';
import { localDate } from '../../dates';
import { SearchSelect } from '../SearchSelect';
import { buildPlantAreaOptions } from '../masterParameters';

/* -------------------------------------------------------------------------
 * Kosakata HSE
 * Semua label disimpan di satu tempat supaya tabel, form, dan cetakan tidak
 * pernah memakai istilah yang berbeda untuk hal yang sama.
 * ---------------------------------------------------------------------- */

export const PERMIT_TYPES = [
    ['HOT_WORK', 'Hot Work (las / potong)'],
    ['CONFINED_SPACE', 'Confined Space'],
    ['WORKING_AT_HEIGHT', 'Working at Height'],
    ['LIFTING', 'Lifting / Rigging'],
    ['EXCAVATION', 'Excavation'],
    ['LOTO', 'LOTO / isolasi energi'],
    ['COLD_WORK', 'Cold Work'],
];

export const PERMIT_STATUS = [
    ['PENDING', 'Menunggu persetujuan'],
    ['APPROVED', 'Disetujui'],
    ['REJECTED', 'Ditolak'],
    ['EXPIRED', 'Kedaluwarsa'],
    ['CLOSED', 'Ditutup'],
];

export const HAZARD_CATEGORIES = [
    ['UNSAFE_ACT', 'Unsafe act'],
    ['UNSAFE_CONDITION', 'Unsafe condition'],
    ['NEAR_MISS', 'Near miss'],
    ['ENVIRONMENT', 'Environment'],
];

export const HAZARD_SEVERITIES = [
    ['LOW', 'Low'],
    ['MEDIUM', 'Medium'],
    ['HIGH', 'High'],
    ['CRITICAL', 'Critical'],
];

export const HAZARD_STATUS = [
    ['OPEN', 'Open'],
    ['IN_PROGRESS', 'In progress'],
    ['RESOLVED', 'Resolved'],
    ['CLOSED', 'Closed'],
    ['REOPENED', 'Reopened'],
];

export const LOG_KINDS = [
    ['tbm', 'Toolbox meeting'],
    ['permit', 'Work permit'],
    ['finding', 'Hazard finding'],
    ['inspection', 'Inspeksi'],
    ['induction', 'Induksi'],
    ['incident', 'Insiden'],
];

export const LOG_STATUS = [
    ['open', 'Open'],
    ['closed', 'Closed'],
];

export const SHIFTS = [
    ['PAGI', 'Pagi'],
    ['SIANG', 'Siang'],
    ['MALAM', 'Malam'],
];

const STATUS_TONE = {
    OPEN: 'pcm-chip--danger',
    IN_PROGRESS: 'pcm-chip--warning',
    /* Menunggu verifikasi HSE: masih status tertunda. */
    RESOLVED: 'pcm-chip--warning',
    CLOSED: 'pcm-chip--success',
    REOPENED: 'pcm-chip--danger',
    PENDING: 'pcm-chip--warning',
    APPROVED: 'pcm-chip--success',
    REJECTED: 'pcm-chip--danger',
    EXPIRED: 'pcm-chip--warning',
    open: 'pcm-chip--danger',
    closed: 'pcm-chip--success',
};

/* Daftar pilihan di atas hanya cadangan. Isi sebenarnya dari master
   (Administrasi -> Parameters, kategori hse_*) lewat /hse-options, yang juga
   dipakai server untuk validasi. Array diganti isinya di tempat supaya semua
   impor yang sudah ada otomatis ikut master. */
const OPTION_LISTS = {
    permit_types: PERMIT_TYPES,
    hazard_categories: HAZARD_CATEGORIES,
    hazard_severities: HAZARD_SEVERITIES,
    log_kinds: LOG_KINDS,
    shifts: SHIFTS,
};

let optionsRequest = null;

export function loadHseOptions() {
    if (!optionsRequest) {
        optionsRequest = api.get('/hse-options')
            .then((data) => {
                Object.entries(OPTION_LISTS).forEach(([key, list]) => {
                    const next = Array.isArray(data?.[key]) ? data[key] : null;
                    if (next && next.length) list.splice(0, list.length, ...next);
                });
                return true;
            })
            .catch(() => {
                optionsRequest = null;
                return false;
            });
    }
    return optionsRequest;
}

/* Master Plant Area dipakai semua kolom lokasi HSE, sama dengan man-hours
   dan Engineering. Dimuat sekali per sesi halaman. */
let plantAreaRequest = null;

export function usePlantAreas(existingValues = []) {
    const [parameters, setParameters] = React.useState([]);
    const [loaded, setLoaded] = React.useState(false);

    React.useEffect(() => {
        let alive = true;
        if (!plantAreaRequest) {
            plantAreaRequest = api.get('/system-parameters').catch((err) => {
                plantAreaRequest = null;
                throw err;
            });
        }
        plantAreaRequest
            .then((data) => { if (alive) setParameters(Array.isArray(data) ? data : []); })
            .catch(() => { if (alive) setParameters([]); })
            .finally(() => { if (alive) setLoaded(true); });
        return () => { alive = false; };
    }, []);

    const extrasKey = existingValues.join('|');
    const options = React.useMemo(
        () => buildPlantAreaOptions(parameters, existingValues.map((v) => String(v || '').trim()).filter(Boolean)),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [parameters, extrasKey]
    );

    return { options, loaded };
}

export function LocationSelect({ value, onChange, existingValues = [], ariaLabel = 'Lokasi', allowCustom = false }) {
    const { options, loaded } = usePlantAreas(existingValues);
    return (
        <SearchSelect
            value={value || ''}
            onChange={onChange}
            options={options}
            placeholder={loaded ? 'Pilih area plant…' : 'Memuat area…'}
            disabled={!loaded}
            allowCustom={allowCustom || (loaded && options.length === 0)}
            ariaLabel={ariaLabel}
        />
    );
}

/* Line number dari master Line List project (Engineering). */
export function LineSelect({ projectId, value, onChange }) {
    const [lines, setLines] = React.useState([]);
    const [loaded, setLoaded] = React.useState(false);

    React.useEffect(() => {
        let alive = true;
        if (!projectId) return undefined;
        api.get(`/line-services?project_id=${projectId}`)
            .then((data) => { if (alive) setLines(Array.isArray(data) ? data : []); })
            .catch(() => { if (alive) setLines([]); })
            .finally(() => { if (alive) setLoaded(true); });
        return () => { alive = false; };
    }, [projectId]);

    const options = React.useMemo(() => {
        const list = lines.map((line) => ({
            value: line.line_no,
            label: line.service_name ? `${line.line_no} · ${line.service_name}` : line.line_no,
        }));
        if (value && !list.some((option) => option.value === value)) {
            list.push({ value, label: `${value} (data lama)` });
        }
        return list;
    }, [lines, value]);

    return (
        <SearchSelect
            value={value || ''}
            onChange={onChange}
            options={options}
            placeholder={loaded ? 'Pilih line dari Line List…' : 'Memuat line…'}
            disabled={!loaded}
            allowCustom={loaded && lines.length === 0}
            ariaLabel="Line / ISO number"
        />
    );
}

export const labelOf = (list, value) => {
    if (!value) return '-';
    const key = String(value).toLowerCase();
    const found = list.find(([k]) => String(k).toLowerCase() === key);
    if (found) return found[1];
    // Nilai di luar daftar (mis. NEAR_MISS) ditampilkan sebagai teks biasa.
    const text = key.replace(/_/g, ' ');
    return text.charAt(0).toUpperCase() + text.slice(1);
};

export const toneOf = (value) => STATUS_TONE[value] || 'pcm-chip--neutral';

export const fmtDate = (value) => {
    if (!value) return '-';
    const raw = String(value).slice(0, 10);
    const parts = raw.split('-');
    if (parts.length !== 3) return raw;
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
};

export const fmtDateTime = (value) => {
    if (!value) return '-';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleString('id-ID', {
        day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit',
    });
};

export const toInputDateTime = (value) => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value).slice(0, 16);
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

export const fmtNumber = (value, digits = 2) => {
    const number = Number(value ?? 0);
    if (!Number.isFinite(number)) return '0';
    return number.toLocaleString('id-ID', {
        minimumFractionDigits: 0,
        maximumFractionDigits: digits,
    });
};

export const today = () => localDate();

/* Nilai datetime-local tidak membawa zona waktu, sedangkan server menyimpan UTC. */
export const fromInputDateTime = (value) => {
    if (!value) return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toISOString();
};

/* Timestamp berjam (mis. masa berlaku permit) -> tanggal lokal untuk filter. */
export const localDateOf = (value) => {
    if (!value) return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value).slice(0, 10) : localDate(date);
};

/* Rentang default laporan: awal bulan berjalan sampai hari ini. */
export const monthRange = () => {
    const now = new Date();
    const pad = (number) => String(number).padStart(2, '0');
    return {
        from: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`,
        to: today(),
    };
};

export const isOverdue = (hazard) => {
    if (!hazard?.due_date) return false;
    if (hazard.status === 'CLOSED' || hazard.status === 'RESOLVED') return false;
    return String(hazard.due_date).slice(0, 10) < today();
};

/* -------------------------------------------------------------------------
 * Bantuan filter tabel
 * ---------------------------------------------------------------------- */

export const matchesSearch = (query, fields = []) => {
    const needle = String(query || '').trim().toLowerCase();
    if (!needle) return true;
    return fields.some((field) => String(field ?? '').toLowerCase().includes(needle));
};

/* Nilai tanggal di database bisa berupa "YYYY-MM-DD" atau timestamp ISO;
   perbandingan dilakukan pada 10 karakter pertama agar aman untuk keduanya. */
export const inDateRange = (value, from, to) => {
    if (!from && !to) return true;
    const raw = String(value || '').slice(0, 10);
    if (!raw) return false;
    if (from && raw < from) return false;
    if (to && raw > to) return false;
    return true;
};

export function useHseFilters() {
    const [search, setSearch] = React.useState('');
    const [status, setStatus] = React.useState('');
    const [from, setFrom] = React.useState('');
    const [to, setTo] = React.useState('');
    const active = Boolean(search.trim() || status || from || to);
    const reset = () => {
        setSearch('');
        setStatus('');
        setFrom('');
        setTo('');
    };
    return { search, setSearch, status, setStatus, from, setFrom, to, setTo, active, reset };
}

/**
 * Semua simpanan HSE dikirim sebagai FormData supaya unggah foto/attachment
 * bisa memakai jalur yang sama dengan form biasa. Laravel membaca _method
 * untuk PUT (spoofing form HTML standar).
 */
export async function submitHseForm(endpoint, payload, files = {}, method = 'POST') {
    const body = new FormData();

    Object.entries(payload).forEach(([key, value]) => {
        if (value === null || value === undefined) return;
        body.append(key, typeof value === 'boolean' ? (value ? '1' : '0') : String(value));
    });

    Object.entries(files).forEach(([key, file]) => {
        if (file) body.append(key, file);
    });

    if (method !== 'POST') body.append('_method', method);

    return api.upload(endpoint, body);
}

/* -------------------------------------------------------------------------
 * Komponen bersama
 * ---------------------------------------------------------------------- */

/* Ikon: Heroicons outline, satu ketebalan garis, digambar inline seperti
   Engineering (DESIGN.md bagian 8). Tidak ada font ikon atau set kedua. */
const ICON_PATHS = {
    search: 'M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z',
    plus: 'M12 4v16m8-8H4',
    printer: 'M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z',
    clipboard: 'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2',
    filter: 'M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z',
    alert: 'M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z',
    shield: 'M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z',
    clock: 'M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z',
    users: 'M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z',
    document: 'M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z',
    chevron: 'M9 5l7 7-7 7',
    check: 'M5 13l4 4L19 7',
    calendar: 'M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z',
};

export function HseIcon({ name, size }) {
    const className = size === 'lg' ? 'pcm-i pcm-i--lg' : size === 'sm' ? 'pcm-i pcm-i--sm' : 'pcm-i';
    return (
        <svg
            className={className}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            focusable="false"
        >
            <path d={ICON_PATHS[name] || ICON_PATHS.clipboard} />
        </svg>
    );
}

/* Modal yang sedang terbuka, urut dari bawah ke atas. Esc hanya menutup modal
   paling atas (pola yang sama dengan jointUi Track J). */
const openModals = [];

function useEscapeToClose(onClose) {
    const closeRef = React.useRef(onClose);
    closeRef.current = onClose;

    React.useEffect(() => {
        const entry = {};
        openModals.push(entry);
        const handleKeyDown = (event) => {
            if (event.key !== 'Escape' || event.defaultPrevented) return;
            if (openModals[openModals.length - 1] !== entry) return;
            event.preventDefault();
            event.stopPropagation();
            closeRef.current?.();
        };
        document.addEventListener('keydown', handleKeyDown);

        return () => {
            document.removeEventListener('keydown', handleKeyDown);
            const index = openModals.indexOf(entry);
            if (index >= 0) openModals.splice(index, 1);
        };
    }, []);
}

/* Modal HSE: tutup lewat tombol, Esc, atau klik backdrop. Bayangan hanya
   elevation 2 lewat kelas pcm-modal. */
export function HseModal({ title, subtitle, onClose, children, footer, size = '' }) {
    useEscapeToClose(onClose);

    return (
        <div
            className="modal show d-block pcm-modal"
            tabIndex="-1"
            role="dialog"
            aria-modal="true"
            style={{ zIndex: 1060 }}
            onMouseDown={(event) => {
                if (event.target === event.currentTarget) onClose();
            }}
        >
            <div className={`modal-dialog modal-dialog-centered modal-dialog-scrollable ${size}`}>
                <div className="modal-content">
                    <div className="modal-header align-items-start">
                        <div>
                            <h5 className="modal-title mb-0">{title}</h5>
                            {subtitle && <p className="pcm-modal__sub mb-0">{subtitle}</p>}
                        </div>
                        <button type="button" className="btn-close" aria-label="Tutup" onClick={onClose} />
                    </div>
                    <div className="modal-body">{children}</div>
                    {footer && <div className="modal-footer">{footer}</div>}
                </div>
            </div>
        </div>
    );
}

export function Field({ label, required = false, hint, children, className = 'col-md-6' }) {
    return (
        <div className={className}>
            <label className="form-label pcm-form-label">
                {label}
                {required && <span style={{ color: 'var(--pcm-danger)' }}> *</span>}
            </label>
            {children}
            {hint && <div className="form-text pcm-cell-sub">{hint}</div>}
        </div>
    );
}

export function StatusBadge({ value, list }) {
    return (
        <span className={`pcm-chip ${toneOf(value)}`}>
            {list ? labelOf(list, value) : (value || '-')}
        </span>
    );
}

/**
 * Header band navy: satu-satunya titik fokus layar, berisi judul modul dan
 * konteks project (acuan Engineering/Material, STAGE bagian 5).
 */
export function HsePageHead({ section, project, actions = null }) {
    return (
        <header className="pcm-page-head mb-4">
            <div className="pcm-page-head__text">
                <span className="pcm-eyebrow">HSE · {section}</span>
                <h1 className="pcm-page-head__title">{project?.name || 'Memuat data project...'}</h1>
                <div className="pcm-page-head__aside mt-2">
                    {project?.job_no && <span className="pcm-note pcm-code">JOB {project.job_no}</span>}
                    {project?.client && <span className="pcm-note">Klien: {project.client}</span>}
                    <span className="pcm-note">Data HSE terkunci ke project ini</span>
                </div>
            </div>
            {actions && <div className="pcm-page-head__aside">{actions}</div>}
        </header>
    );
}

/**
 * Deretan tile KPI (pcm-tile). Semua angka dihitung dari baris API yang sudah
 * dimuat; nilai yang belum ada ditampilkan "-", bukan nol karangan.
 */
const TILE_TONE = {
    primary: 'pcm-tile__value pcm-tile__value--primary',
    warning: 'pcm-tile__value pcm-tile__value--warning',
};

export function HseTiles({ items = [] }) {
    const col = items.length >= 4 ? 'col-6 col-xl-3' : 'col-6 col-lg-4';
    return (
        <div className="row g-3 mb-4">
            {items.map((item) => (
                <div key={item.label} className={col}>
                    <div className="pcm-tile">
                        <span className="pcm-tile__label">{item.label}</span>
                        <strong
                            className={TILE_TONE[item.tone] || 'pcm-tile__value'}
                            style={item.tone === 'danger' ? { color: 'var(--pcm-danger)' } : undefined}
                        >
                            {item.value ?? '-'}
                            {item.unit && <span className="pcm-tile__unit">{item.unit}</span>}
                        </strong>
                        {item.note && <span className="pcm-kpi__foot">{item.note}</span>}
                    </div>
                </div>
            ))}
        </div>
    );
}

/* Tombol cetak seragam untuk semua layar HSE. */
export function PrintButton({ onClick, label = 'Cetak / PDF', light = false }) {
    return (
        <button
            type="button"
            className={`btn btn-sm ${light ? 'btn-outline-light fw-bold' : 'btn-outline-secondary'} d-inline-flex align-items-center gap-1`}
            onClick={onClick}
        >
            <HseIcon name="printer" size="sm" />
            <span>{label}</span>
        </button>
    );
}

/* Tombol aksi utama (tambah data) dengan ikon plus. */
export function AddButton({ onClick, children }) {
    return (
        <button
            type="button"
            className="btn btn-primary btn-sm d-inline-flex align-items-center gap-1"
            onClick={onClick}
        >
            <HseIcon name="plus" size="sm" />
            <span>{children}</span>
        </button>
    );
}

export function SectionToolbar({ title, description, count, children }) {
    return (
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-3">
            <div>
                <h2 className="h4 fw-bold text-dark mb-1">{title}</h2>
                <p className="pcm-cell-sub mb-0">
                    {description}
                    {typeof count === 'number' && (
                        <span className="ms-1 fw-semibold" style={{ color: 'var(--pcm-ink)' }}>({count} baris)</span>
                    )}
                </p>
            </div>
            <div className="d-flex flex-wrap align-items-center gap-2">{children}</div>
        </div>
    );
}

/**
 * FilterField: pembungkus label kecil untuk kontrol filter.
 */
export function FilterField({ label, children, width = 150, showLabel = false }) {
    return (
        <div style={{ position: 'relative', flex: `0 1 ${width}px`, minWidth: Math.min(width, 125) }}>
            <label className={showLabel ? 'form-label pcm-form-label mb-1' : 'visually-hidden'}>{label}</label>
            {children}
        </div>
    );
}

/* Input tanggal dengan placeholder: tampil sebagai teks selama kosong, lalu
   berubah menjadi pemilih tanggal saat difokuskan. */
function DateInput({ value, onChange, placeholder }) {
    const [focused, setFocused] = useState(false);
    const asDate = focused || Boolean(value);

    return (
        <input
            type={asDate ? 'date' : 'text'}
            className="form-control form-control-sm"
            placeholder={placeholder}
            aria-label={placeholder}
            value={value || ''}
            onFocus={(event) => {
                setFocused(true);
                const input = event.target;
                window.setTimeout(() => { try { input.showPicker?.(); } catch { /* butuh gestur pengguna */ } }, 0);
            }}
            onBlur={() => setFocused(false)}
            onChange={(event) => onChange(event.target.value)}
        />
    );
}

/**
 * HseFilters: satu toolbar filter (cari + kontrol tambahan) untuk semua tabel
 * HSE, bentuknya sama dengan toolbar Engineering. Jumlah baris yang tampil
 * selalu dilaporkan apa adanya.
 */
export function HseFilters({
    search = '',
    onSearchChange,
    placeholder = 'Cari…',
    children,
    shown = 0,
    total = 0,
    active = false,
    onReset,
}) {
    /* Pencarian, filter, dan jumlah baris selalu satu baris. Bila
       jumlah baris membuat baris melebar, teksnya disembunyikan. */
    const barRef = useRef(null);
    const countRef = useRef(null);
    const [countFits, setCountFits] = useState(true);

    useLayoutEffect(() => {
        const bar = barRef.current;
        const count = countRef.current;
        if (!bar || !count) return undefined;

        const measure = () => {
            count.style.display = '';
            const fits = bar.scrollWidth <= bar.clientWidth + 1;
            count.style.display = fits ? '' : 'none';
            setCountFits(fits);
        };
        measure();
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
        observer?.observe(bar);
        return () => observer?.disconnect();
    }, [shown, total, active]);

    return (
        <div className="pcm-toolbar mb-3 d-block">
            <div
                ref={barRef}
                className="pcm-filter-bar mb-0 align-items-center"
                style={{ flexWrap: 'nowrap', overflowX: 'auto' }}
            >
                <div className="pcm-search pcm-filter-search" style={{ flex: '1 1 10rem', minWidth: '9rem' }}>
                    <span className="pcm-search__icon"><HseIcon name="search" size="sm" /></span>
                    <input
                        type="search"
                        className="form-control form-control-sm pcm-filter-input"
                        style={{ paddingLeft: '2.35rem' }}
                        placeholder={placeholder}
                        value={search}
                        onChange={(event) => onSearchChange(event.target.value)}
                        aria-label="Cari data"
                    />
                </div>
                {children}
                {active && (
                    <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onReset}>
                        Reset filter
                    </button>
                )}
                <span
                    ref={countRef}
                    className="pcm-count text-nowrap"
                    style={{ lineHeight: '42px' }}
                    aria-live="polite"
                    aria-hidden={!countFits}
                >
                    <strong>{shown}</strong> dari <strong>{total}</strong> baris
                </span>
            </div>
        </div>
    );
}

export function StatusFilter({ value, onChange, options, label = 'Status' }) {
    return (
        <FilterField label={label} width={160}>
            <select
                className="form-select form-select-sm"
                aria-label={label}
                value={value}
                onChange={(event) => onChange(event.target.value)}
            >
                <option value="">Semua status</option>
                {options.map(([key, text]) => (
                    <option key={key} value={key}>{text}</option>
                ))}
            </select>
        </FilterField>
    );
}

export function DateRangeFilter({
    from, to, onFromChange, onToChange,
    labelFrom = 'Dari tanggal', labelTo = 'Sampai tanggal', showLabel = false,
}) {
    const field = (label, value, onChange) => (
        <FilterField label={label} width={150} showLabel={showLabel}>
            {showLabel ? (
                <input
                    type="date"
                    className="form-control form-control-sm"
                    value={value}
                    onChange={(event) => onChange(event.target.value)}
                />
            ) : (
                <DateInput value={value} onChange={onChange} placeholder={label} />
            )}
        </FilterField>
    );

    return (
        <>
            {field(labelFrom, from, onFromChange)}
            {field(labelTo, to, onToChange)}
        </>
    );
}

/**
 * Berkas HSE disimpan privat, jadi dibuka lewat endpoint bertoken dan bukan
 * lewat URL langsung. `row[field]` hanya dipakai untuk tahu berkasnya ada.
 */
export function PhotoLink({ resource, row, field, label = 'Foto' }) {
    const [busy, setBusy] = React.useState(false);
    if (!row?.id || !row[field]) return <span className="pcm-cell-sub">-</span>;

    const open = async () => {
        setBusy(true);
        try {
            await api.openFile(`/hse-files/${resource}/${row.id}/${field}`, `${resource}-${row.id}`);
        } catch (err) {
            notify(err.message || 'Berkas gagal dibuka.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <button type="button" className="btn btn-link btn-sm p-0 small fw-semibold" onClick={open} disabled={busy}>
            {busy ? 'Membuka…' : label}
        </button>
    );
}

/**
 * Status kosong di dalam tabel: penjelasan plus tombol yang menyelesaikannya.
 * Label tombol sengaja berbeda dari tombol utama di toolbar.
 */
export function EmptyState({ colSpan, title, message, actionLabel, onAction }) {
    return (
        <tr>
            <td colSpan={colSpan} className="p-0 pcm-empty-cell">
                <div className="pcm-state border-0 bg-transparent py-4">
                    <span className="pcm-state__icon"><HseIcon name="clipboard" size="lg" /></span>
                    {title && <p className="pcm-state__title">{title}</p>}
                    <p className="pcm-state__text">{message}</p>
                    {actionLabel && onAction && (
                        <button type="button" className="btn btn-outline-primary btn-sm mt-3" onClick={onAction}>
                            {actionLabel}
                        </button>
                    )}
                </div>
            </td>
        </tr>
    );
}

/* Status loading dan error layar (DESIGN.md bagian 9). */
export function LoadingState({ text = 'Memuat data HSE dari server.' }) {
    return (
        <div className="pcm-state mb-4" role="status" aria-live="polite">
            <span className="spinner-border spinner-border-sm text-primary mb-2" aria-hidden="true" />
            <p className="pcm-state__title">Memuat data</p>
            <p className="pcm-state__text">{text}</p>
        </div>
    );
}

export function ErrorAlert({ message }) {
    if (!message) return null;
    return (
        <div role="alert" className="alert alert-danger py-2 small d-flex align-items-start gap-2">
            <HseIcon name="alert" size="sm" />
            <span>{message}</span>
        </div>
    );
}

/* Kolom AKSI selalu ada; baris tanpa aksi yang diizinkan menampilkan "-". */
export function RowActions({ children }) {
    const items = React.Children.toArray(children).filter(Boolean);
    if (items.length === 0) return <span className="pcm-cell-sub">-</span>;
    return <div className="d-inline-flex flex-nowrap justify-content-center gap-1">{items}</div>;
}

/* Judul kolom tabel register, gaya Engineering. */
export function Th({ children, className = '', style }) {
    return (
        <th scope="col" className={className} style={style}>
            <span className="pcm-th-title">{children}</span>
        </th>
    );
}

/* -------------------------------------------------------------------------
 * Cetakan
 * Satu komponen untuk semua modul. Isi hanya berasal dari baris database;
 * tidak ada angka atau narasi yang dikarang di sini.
 * ---------------------------------------------------------------------- */

export function PrintSheet({ project, sections, user, period = null, summary = null }) {
    const printedAt = fmtDateTime(new Date().toISOString());
    const jobNo = project?.job_no || '-';
    const single = sections.length === 1 ? sections[0] : null;
    const title = period ? 'Laporan HSE per Periode' : (single ? single.title : 'Laporan HSE Gabungan');
    const subtitle = period
        ? 'Rekap kegiatan HSE dalam rentang tanggal: log harian, permit, hazard, toolbox meeting, dan man-hours'
        : (single ? single.description : 'Seluruh register HSE project: log harian, permit, hazard, toolbox meeting, dan man-hours');
    const documentCode = period ? 'RPT' : (single ? single.code : 'ALL');
    const totalRows = sections.reduce((sum, section) => sum + section.rows.length, 0);

    /* Ringkasan: angka periode, atau jumlah baris per modul. */
    const cards = summary && summary.length > 0
        ? summary.map((item) => ({ label: item.label, value: item.value, note: item.note }))
        : sections.map((section) => ({ label: section.title, value: fmtNumber(section.rows.length, 0), note: 'baris tercatat' }));

    /* Format dokumen resmi bersama (.pcm-printable di main.css, sama dengan
       laporan PM). Dirender langsung di <body> supaya lebar mengikuti kertas. */
    return createPortal(
        <div className="pcm-printable pcm-printable--active hse-print-sheet">
            <div className="pcm-doc-header">
                <div className="pcm-doc-eyebrow">
                    <span>PCM Piping Suite</span>
                    <span>Dokumen Resmi &middot; HSE Department</span>
                </div>
                <h1 className="pcm-doc-title">{title}</h1>
                <div className="pcm-doc-subtitle">{subtitle}</div>
                <div className="pcm-doc-meta">
                    <div><span>Nama Proyek</span><strong>{project?.name || '-'}</strong></div>
                    <div><span>Job No</span><strong>{jobNo}</strong></div>
                    <div><span>Client</span><strong>{project?.client || '-'}</strong></div>
                    <div><span>No. Dokumen</span><strong>HSE-{documentCode}/{jobNo} Rev. 0</strong></div>
                    <div>
                        <span>{period ? 'Periode' : 'Cakupan'}</span>
                        <strong>{period ? `${fmtDate(period.from)} s.d. ${fmtDate(period.to)}` : 'Semua data project'}</strong>
                    </div>
                    <div><span>Tanggal Cetak</span><strong>{printedAt}</strong></div>
                </div>
            </div>

            <div className="pcm-doc-section-title">Ringkasan</div>
            <table className="pcm-doc-kpi">
                <tbody>
                    <tr>
                        {cards.map((card) => (
                            <td key={card.label} style={{ width: `${100 / cards.length}%` }}>
                                <div className="pcm-doc-kpi__label">{card.label}</div>
                                <div className="pcm-doc-kpi__value">{card.value}</div>
                                {card.note && <div className="pcm-doc-kpi__note">{card.note}</div>}
                            </td>
                        ))}
                    </tr>
                </tbody>
            </table>

            {sections.map((section, index) => (
                <section key={section.title} className="hse-doc-section">
                    <div className="pcm-doc-section-title">
                        {sections.length > 1 ? `${index + 1}. ` : ''}{section.title}
                    </div>
                    {/* Lebar kolom tetap (persen) supaya semua tabel seragam di halaman. */}
                    <table className="pcm-table hse-doc-table">
                        <colgroup>
                            <col style={{ width: '5%' }} />
                            {section.columns.map((column, columnIndex) => (
                                <col key={column} style={{ width: `${(section.widths?.[columnIndex] ?? 96 / section.columns.length) * (95 / 96)}%` }} />
                            ))}
                        </colgroup>
                        <thead>
                            <tr>
                                <th className="text-center">No</th>
                                {section.columns.map((column, columnIndex) => (
                                    <th key={column} className={section.numeric?.includes(columnIndex) ? 'text-end' : ''}>{column}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {section.rows.length === 0 ? (
                                <tr>
                                    <td colSpan={section.columns.length + 1} className="text-center">
                                        Tidak ada data {section.title} pada {period ? 'periode' : 'project'} ini.
                                    </td>
                                </tr>
                            ) : section.rows.map((row, rowIndex) => (
                                <tr key={rowIndex}>
                                    <td className="text-center">{rowIndex + 1}</td>
                                    {row.map((cell, cellIndex) => (
                                        <td
                                            key={cellIndex}
                                            className={[
                                                section.numeric?.includes(cellIndex) ? 'text-end' : '',
                                                section.nowrap?.includes(cellIndex) ? 'text-nowrap' : '',
                                            ].join(' ').trim() || undefined}
                                        >
                                            {cell === null || cell === undefined || cell === '' ? '-' : cell}
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </section>
            ))}

            <div className="pcm-doc-sign">
                <div className="pcm-doc-sign__grid">
                    {[
                        ['Disusun Oleh', user?.name, 'HSE Officer'],
                        ['Diperiksa Oleh', '', 'HSE Supervisor'],
                        ['Disetujui Oleh', '', 'Project Manager'],
                    ].map(([label, name, role]) => (
                        <div key={label}>
                            <div className="pcm-doc-sign__role">{label}</div>
                            <div className="pcm-doc-sign__space" />
                            <div className="pcm-doc-sign__name">{name || '-'}</div>
                            <div className="pcm-doc-sign__role">{role}</div>
                        </div>
                    ))}
                </div>
                <div className="pcm-doc-footer">
                    <span>PCM Piping Suite - Laporan HSE &middot; {fmtNumber(totalRows, 0)} baris data</span>
                    <span>Dicetak: {printedAt} oleh {user?.name || '-'}</span>
                </div>
            </div>
        </div>,
        document.body
    );
}

export function HsePrintStyles() {
    return (
        <style>{`
            .hse-print-sheet { display: none; }
            @media print {
                body > *:not(.hse-print-sheet) { display: none !important; }
                .hse-print-sheet { display: block !important; }
                /* Tabel HSE punya banyak kolom: huruf sedikit lebih kecil dari
                   tabel laporan PM, lebar kolom tetap agar seragam. */
                .hse-print-sheet table.pcm-table.hse-doc-table {
                    table-layout: fixed;
                    font-family: Arial, Helvetica, sans-serif;
                    font-size: 7.5pt;
                }
                /* Gaya header tabel layar memakai !important (nowrap, huruf
                   besar); untuk cetak header boleh turun baris. */
                .hse-print-sheet table.pcm-table.hse-doc-table thead th {
                    font-size: 6.5pt !important;
                    text-transform: uppercase !important;
                    letter-spacing: 0 !important;
                    white-space: normal !important;
                    overflow-wrap: normal !important;
                    vertical-align: bottom !important;
                    border: 1px solid #000 !important;
                    border-bottom: 2px solid #000 !important;
                }
                .hse-print-sheet table.pcm-table.hse-doc-table th,
                .hse-print-sheet table.pcm-table.hse-doc-table td {
                    padding: 3px 4px !important;
                    overflow-wrap: break-word;
                    word-break: normal;
                    hyphens: manual;
                }
                .hse-print-sheet .text-end { text-align: right !important; }
                .hse-print-sheet .text-center { text-align: center !important; }
            }
        `}</style>
    );
}
