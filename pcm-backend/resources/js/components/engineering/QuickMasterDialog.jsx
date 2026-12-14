import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../api';

/**
 * Popup kecil di atas form drawing untuk menambah data master dari kartu joint.
 *   kind="item" -> Item baru beserta Spec-nya (Master Material)
 *   kind="spec" -> Spec baru untuk Item yang sedang dipilih (Master Material)
 *   kind="size" -> Size (NPS) baru (Master Diameter)
 * Isian berupa teks biasa. Kolom master yang wajib di database tetapi tidak ditanyakan
 * diisi otomatis: Material Group dari Item yang sama bila ada, selain itu "N/A".
 * Data yang sudah ada tidak dibuat ulang; nilainya langsung dipakai.
 */

const norm = (value) => String(value || '').trim().toLowerCase();

/** Kode master material unik: KATEGORI-SPEC, ditambah angka bila sudah dipakai. */
const materialCode = (category, specification, standards) => {
    const part = (text, max) => String(text || '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, max);
    const base = [part(category, 12), part(specification, 24)].filter(Boolean).join('-') || 'MAT';
    const used = new Set(standards.map((std) => String(std.code || '').toUpperCase()));
    let code = base;
    for (let n = 2; used.has(code); n += 1) code = `${base}-${n}`;
    return code;
};

const TITLES = {
    item: 'Tambah Item Baru',
    spec: 'Tambah Spec Baru',
    size: 'Tambah Size Baru',
};

export function QuickMasterDialog({ kind, item = '', materialStandards = [], pipeStandards = [], onSaved, onClose }) {
    const [form, setForm] = useState({ category: '', specification: '', nps: '' });
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const firstInput = useRef(null);
    const set = (field) => (e) => setForm((prev) => ({ ...prev, [field]: e.target.value }));

    useEffect(() => {
        firstInput.current?.focus();
        // Esc hanya menutup popup ini, tidak ikut menutup form drawing di bawahnya.
        const onKey = (event) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            onClose();
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [onClose]);

    const save = async (event) => {
        event.preventDefault();
        // Event React merambat lewat portal; jangan sampai ikut men-submit form drawing.
        event.stopPropagation();
        setError('');
        const category = kind === 'item' ? form.category.trim() : item;
        const specification = form.specification.trim();
        const nps = form.nps.trim();

        if (kind === 'item' && (!category || !specification)) return setError('Item dan Spec wajib diisi.');
        if (kind === 'spec' && !specification) return setError('Spec wajib diisi.');
        if (kind === 'size' && !nps) return setError('Size wajib diisi.');

        if (kind === 'size') {
            const existing = pipeStandards.find((row) => norm(row.nps) === norm(nps));
            if (existing) return onSaved(existing, false);
        } else {
            const existing = materialStandards.find((std) => norm(std.category) === norm(category)
                && (norm(std.specification) === norm(specification) || norm(std.code) === norm(specification)));
            if (existing) return onSaved(existing, false);
        }

        const sameItem = materialStandards.find((std) => norm(std.category) === norm(category) && std.material_group);
        const payload = kind === 'size'
            ? { nps, schedule: 'N/A', standard_length_m: '6' }
            : {
                code: materialCode(category, specification, materialStandards),
                category,
                specification,
                material_group: sameItem?.material_group || 'N/A',
                class: 'N/A',
                rating: 'N/A',
                rating_class: 'N/A',
            };

        setSaving(true);
        try {
            const saved = await api.post(kind === 'size' ? '/pipe-standards' : '/material-standards', payload);
            onSaved(saved && typeof saved === 'object' ? saved : payload, true);
        } catch (err) {
            setError(err.message || 'Gagal menyimpan ke master.');
        } finally {
            setSaving(false);
        }
        return undefined;
    };

    const field = (name, label, placeholder, ref) => (
        <div className="mb-3">
            <label className="form-label small fw-bold mb-1" htmlFor={`qm-${name}`}>{label}</label>
            <input
                ref={ref}
                id={`qm-${name}`}
                type="text"
                className="form-control"
                value={form[name]}
                onChange={set(name)}
                placeholder={placeholder}
                autoComplete="off"
            />
        </div>
    );

    return createPortal(
        <div
            className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center p-3"
            style={{ zIndex: 1090, background: 'rgba(15, 23, 42, 0.45)' }}
            onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }}
        >
            <form
                role="dialog"
                aria-modal="true"
                aria-labelledby="qm-title"
                className="bg-white rounded shadow w-100"
                style={{ maxWidth: 420 }}
                onSubmit={save}
            >
                <div className="d-flex align-items-center justify-content-between px-3 py-2 border-bottom">
                    <h2 id="qm-title" className="h6 fw-bold mb-0 text-dark">{TITLES[kind]}</h2>
                    <button type="button" className="btn btn-link text-dark p-0 fs-4 lh-1 text-decoration-none" onClick={onClose} aria-label="Tutup popup" disabled={saving}>&times;</button>
                </div>
                <div className="p-3">
                    {kind === 'item' && (
                        <>
                            {field('category', 'Item', 'Isi Nama Item Baru', firstInput)}
                            {field('specification', 'Spec', 'Isi Spec Untuk Item Ini')}
                        </>
                    )}
                    {kind === 'spec' && (
                        <>
                            <div className="mb-3">
                                <div className="form-label small fw-bold mb-1">Item</div>
                                <div className="form-control bg-light" aria-readonly="true">{item}</div>
                            </div>
                            {field('specification', 'Spec', 'Isi Spec Baru', firstInput)}
                        </>
                    )}
                    {kind === 'size' && field('nps', 'Size (NPS)', 'Isi Ukuran NPS Baru', firstInput)}
                    <div className="pcm-cell-sub">
                        {kind === 'size' ? 'Disimpan ke Master Diameter.' : 'Disimpan ke Master Material.'}
                    </div>
                    {error && <div className="text-danger small mt-2" role="alert">{error}</div>}
                </div>
                <div className="d-flex justify-content-end gap-2 px-3 py-2 border-top">
                    <button type="button" className="btn btn-outline-secondary btn-sm fw-bold" onClick={onClose} disabled={saving}>Batal</button>
                    <button type="submit" className="btn btn-primary btn-sm fw-bold" disabled={saving}>{saving ? 'Menyimpan...' : 'Simpan'}</button>
                </div>
            </form>
        </div>,
        document.body,
    );
}
