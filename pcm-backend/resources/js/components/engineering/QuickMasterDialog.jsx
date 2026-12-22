import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../api';

/**
 * Popup kecil di atas form drawing untuk menambah data master dari kartu joint
 * maupun tabel Material Isometric.
 *   kind="item"     -> Item baru beserta Spec & Material Group (Master Material)
 *   kind="spec"     -> Spec baru untuk Item yang sedang dipilih (Master Material)
 *   kind="size"     -> Size (NPS) baru + Schedule opsional (Master Diameter)
 *   kind="schedule" -> Schedule baru untuk Size yang dipilih (Master Diameter)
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
    item: 'Tambah Material Baru',
    spec: 'Tambah Spec Baru',
    size: 'Tambah Size Baru',
    schedule: 'Tambah Schedule Baru',
};

const isClassedCategory = (item) => /flange|valve/.test(String(item || '').toLowerCase());

export function QuickMasterDialog({ kind, item = '', nps: initialNps = '', materialStandards = [], pipeStandards = [], systemParameters = [], onSaved, onClose }) {
    const [form, setForm] = useState({ category: '', specification: '', material_group: '', mat_class: '', nps: initialNps || '', schedule: '' });
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const firstInput = useRef(null);
    const set = (field) => (e) => setForm((prev) => ({ ...prev, [field]: e.target.value }));

    const classOptions = useMemo(() => (
        (systemParameters || [])
            .filter((p) => p.category === 'flange_class' && p.is_active !== false && p.is_active !== 0)
            .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
            .map((p) => String(p.name || '').trim())
            .filter(Boolean)
    ), [systemParameters]);

    const groupSuggestions = useMemo(() => (
        Array.from(new Set((materialStandards || []).map((s) => String(s.material_group || '').trim()).filter((g) => g && g !== 'N/A'))).sort()
    ), [materialStandards]);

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
        const nps = kind === 'schedule' ? String(initialNps || '').trim() : form.nps.trim();
        const schedule = form.schedule.trim();

        if (kind === 'item' && (!category || !specification)) return setError('Komponen dan Spec wajib diisi.');
        if (kind === 'spec' && !specification) return setError('Spec wajib diisi.');
        if (kind === 'size' && !nps) return setError('Size wajib diisi.');
        if (kind === 'schedule' && (!nps || !schedule)) return setError('Size dan Schedule wajib diisi.');

        const matClass = kind === 'item' && isClassedCategory(category) ? form.mat_class.trim() : '';
        if (kind === 'size') {
            const existing = pipeStandards.find((row) => norm(row.nps) === norm(nps) && (!schedule || norm(row.schedule) === norm(schedule)));
            if (existing) return onSaved(existing, false);
        } else if (kind === 'schedule') {
            const existing = pipeStandards.find((row) => norm(row.nps) === norm(nps) && norm(row.schedule) === norm(schedule));
            if (existing) return onSaved(existing, false);
        } else {
            const existing = materialStandards.find((std) => norm(std.category) === norm(category)
                && (norm(std.specification) === norm(specification) || norm(std.code) === norm(specification))
                && (!matClass || norm(std.class) === norm(matClass)));
            if (existing) return onSaved(existing, false);
        }

        const classNum = matClass.match(/\b(\d+)\b/)?.[1] || '';
        const baseCode = materialCode(category, classNum ? `${specification}-${classNum}` : specification, materialStandards);
        const sameItem = materialStandards.find((std) => norm(std.category) === norm(category) && std.material_group && std.material_group !== 'N/A');
        const payload = (kind === 'size' || kind === 'schedule')
            ? { nps, schedule: schedule || 'N/A', standard_length_m: '6' }
            : {
                code: baseCode,
                category,
                specification,
                material_group: form.material_group.trim() || sameItem?.material_group || 'Carbon Steel',
                class: matClass || 'N/A',
                rating: classNum ? `${classNum}#` : 'N/A',
                rating_class: classNum ? `Class ${classNum}#` : 'N/A',
            };

        setSaving(true);
        try {
            const saved = await api.post((kind === 'size' || kind === 'schedule') ? '/pipe-standards' : '/material-standards', payload);
            onSaved(saved && typeof saved === 'object' ? saved : payload, true);
        } catch (err) {
            setError(err.message || 'Gagal menyimpan ke master.');
        } finally {
            setSaving(false);
        }
        return undefined;
    };

    const field = (name, label, placeholder, ref, listId) => (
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
                list={listId}
                autoComplete="off"
            />
        </div>
    );

    const isPipeMaster = kind === 'size' || kind === 'schedule';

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
                            {field('category', 'Komponen / Item', 'Isi Nama Komponen Baru', firstInput)}
                            {field('specification', 'Spec', 'Isi Spec Untuk Komponen Ini')}
                            {isClassedCategory(form.category) && classOptions.length > 0 && (
                                <div className="mb-3">
                                    <label className="form-label small fw-bold mb-1" htmlFor="qm-mat_class">Class (Flange / Valve)</label>
                                    <select id="qm-mat_class" className="form-select" value={form.mat_class} onChange={set('mat_class')}>
                                        <option value="">Pilih Class</option>
                                        {classOptions.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                                    </select>
                                </div>
                            )}
                            {field('material_group', 'Material Group (opsional)', 'Pilih atau Isi Material Group', null, 'qm-group-list')}
                            <datalist id="qm-group-list">
                                {groupSuggestions.map((g) => <option key={g} value={g} />)}
                            </datalist>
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
                    {kind === 'size' && (
                        <>
                            {field('nps', 'Size (NPS)', 'Isi Ukuran NPS Baru', firstInput)}
                            {field('schedule', 'Schedule (opsional)', 'Isi Schedule Untuk Ukuran Ini')}
                        </>
                    )}
                    {kind === 'schedule' && (
                        <>
                            <div className="mb-3">
                                <div className="form-label small fw-bold mb-1">Size (NPS)</div>
                                <div className="form-control bg-light" aria-readonly="true">{initialNps}</div>
                            </div>
                            {field('schedule', 'Schedule', 'Isi Schedule Baru', firstInput)}
                        </>
                    )}
                    <div className="pcm-cell-sub">
                        {isPipeMaster ? 'Disimpan ke Master Diameter.' : 'Disimpan ke Master Material.'}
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
