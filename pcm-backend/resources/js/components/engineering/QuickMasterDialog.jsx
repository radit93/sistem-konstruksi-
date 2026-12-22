import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../api';

/**
 * Popup di atas form drawing / BOM untuk menambah atau mengubah data master:
 *   kind="item"     -> Master Material Standard (lengkap: kategori, kode, spec, group, sch, class, size range)
 *   kind="spec"     -> Spec baru untuk kategori terpilih (Master Material)
 *   kind="size"     -> Master Diameter & Thickness (NPS, Schedule, DN, OD, WT, Weight, Panjang)
 *   kind="schedule" -> Schedule baru untuk Size terpilih (Master Diameter & Thickness)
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
    item: { create: 'Tambah Master Material', edit: 'Ubah Master Material' },
    spec: { create: 'Tambah Spec Baru', edit: 'Ubah Spec Material' },
    size: { create: 'Tambah Master Size (NPS)', edit: 'Ubah Master Size (NPS)' },
    schedule: { create: 'Tambah Master Schedule', edit: 'Ubah Master Schedule' },
};

const isClassedCategory = (item) => /flange|valve/.test(String(item || '').toLowerCase());

const STANDARD_CATEGORIES = [
    'Pipe',
    'Elbow LR',
    'Elbow SR',
    'Tee',
    'Tee Reducer',
    'Reducer Concentric',
    'Reducer Eccentric',
    'Weldolet',
    'Fitting',
    'Flange',
    'Valve',
    'Gasket',
    'Fastener',
    'Consumable',
];

export function QuickMasterDialog({
    kind,
    mode = 'create',
    initialRecord = null,
    item = '',
    nps: initialNps = '',
    materialStandards = [],
    pipeStandards = [],
    systemParameters = [],
    onSaved,
    onClose,
}) {
    const isEdit = mode === 'edit' && Boolean(initialRecord?.id);
    const isPipeMaster = kind === 'size' || kind === 'schedule';

    const [form, setForm] = useState(() => {
        if (isPipeMaster) {
            return {
                nps: initialRecord?.nps || initialNps || '',
                schedule: initialRecord?.schedule && initialRecord.schedule !== 'N/A' ? initialRecord.schedule : '',
                dn: initialRecord?.dn || '',
                outer_diameter_mm: initialRecord?.outer_diameter_mm ?? '',
                wall_thickness_mm: initialRecord?.wall_thickness_mm ?? '',
                weight_kg_m: initialRecord?.weight_kg_m ?? '',
                standard_length_m: initialRecord?.standard_length_m ?? '6',
            };
        }
        return {
            category: initialRecord?.category || (kind === 'spec' ? item : ''),
            code: initialRecord?.code || '',
            specification: initialRecord?.specification || '',
            material_group: initialRecord?.material_group && initialRecord.material_group !== 'N/A' ? initialRecord.material_group : '',
            schedule: initialRecord?.schedule && initialRecord.schedule !== 'N/A' ? initialRecord.schedule : '',
            mat_class: initialRecord?.class && initialRecord.class !== 'N/A' ? initialRecord.class : '',
            size_range: initialRecord?.size_range && initialRecord.size_range !== 'N/A' ? initialRecord.size_range : '',
        };
    });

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

    const categorySuggestions = useMemo(() => Array.from(new Set([
        ...STANDARD_CATEGORIES,
        ...(materialStandards || []).map((s) => String(s.category || '').trim()).filter(Boolean),
    ])), [materialStandards]);

    const groupSuggestions = useMemo(() => Array.from(new Set([
        'Carbon Steel',
        'Stainless Steel',
        'Alloy Steel',
        ...(materialStandards || []).map((s) => String(s.material_group || '').trim()).filter((g) => g && g !== 'N/A'),
    ])).sort(), [materialStandards]);

    const scheduleSuggestions = useMemo(() => Array.from(new Set([
        'Sch 10S', 'Sch 40', 'Sch 40S', 'Sch 80', 'Sch 160', 'STD', 'XS', 'XXS',
        ...(pipeStandards || []).map((p) => String(p.schedule || '').trim()).filter((s) => s && s !== 'N/A'),
    ])), [pipeStandards]);

    useEffect(() => {
        firstInput.current?.focus();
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
        event.stopPropagation();
        setError('');

        if (isPipeMaster) {
            const nps = (kind === 'schedule' && !isEdit) ? String(initialNps || '').trim() : String(form.nps || '').trim();
            const schedule = String(form.schedule || '').trim();
            if (!nps) return setError('Size (NPS) wajib diisi.');
            if (kind === 'schedule' && !schedule) return setError('Schedule wajib diisi.');

            if (!isEdit) {
                if (kind === 'size') {
                    const existing = pipeStandards.find((row) => norm(row.nps) === norm(nps) && (!schedule || norm(row.schedule) === norm(schedule)));
                    if (existing) return onSaved(existing, false);
                } else {
                    const existing = pipeStandards.find((row) => norm(row.nps) === norm(nps) && norm(row.schedule) === norm(schedule));
                    if (existing) return onSaved(existing, false);
                }
            }

            const payload = {
                nps,
                schedule: schedule || 'N/A',
                dn: String(form.dn || '').trim() || null,
                outer_diameter_mm: form.outer_diameter_mm === '' ? null : Number(form.outer_diameter_mm),
                wall_thickness_mm: form.wall_thickness_mm === '' ? null : Number(form.wall_thickness_mm),
                weight_kg_m: form.weight_kg_m === '' ? null : Number(form.weight_kg_m),
                standard_length_m: form.standard_length_m === '' ? 6 : Number(form.standard_length_m),
            };

            setSaving(true);
            try {
                const saved = isEdit
                    ? await api.put(`/pipe-standards/${initialRecord.id}`, payload)
                    : await api.post('/pipe-standards', payload);
                onSaved(saved && typeof saved === 'object' ? saved : payload, !isEdit);
            } catch (err) {
                setError(err.message || 'Gagal menyimpan ke Master Diameter.');
            } finally {
                setSaving(false);
            }
            return undefined;
        }

        const category = kind === 'item' ? String(form.category || '').trim() : String(item || form.category || '').trim();
        const specification = String(form.specification || '').trim();
        if (!category || !specification) return setError('Kategori / Komponen dan Specification wajib diisi.');

        const matClass = isClassedCategory(category) ? String(form.mat_class || '').trim() : '';
        if (!isEdit) {
            const existing = materialStandards.find((std) => norm(std.category) === norm(category)
                && (norm(std.specification) === norm(specification) || norm(std.code) === norm(specification))
                && (!matClass || norm(std.class) === norm(matClass)));
            if (existing) return onSaved(existing, false);
        }

        const classNum = matClass.match(/\b(\d+)\b/)?.[1] || '';
        const sameItem = materialStandards.find((std) => norm(std.category) === norm(category) && std.material_group && std.material_group !== 'N/A');
        const code = String(form.code || '').trim()
            || materialCode(category, classNum ? `${specification}-${classNum}` : specification, materialStandards);

        const payload = {
            code,
            category,
            specification,
            material_group: String(form.material_group || '').trim() || sameItem?.material_group || 'Carbon Steel',
            schedule: String(form.schedule || '').trim() || 'N/A',
            size_range: String(form.size_range || '').trim() || '1/2" - 24"',
            class: matClass || 'N/A',
            rating: classNum ? `${classNum}#` : 'N/A',
            rating_class: classNum ? `Class ${classNum}#` : 'N/A',
        };

        setSaving(true);
        try {
            const saved = isEdit
                ? await api.put(`/material-standards/${initialRecord.id}`, payload)
                : await api.post('/material-standards', payload);
            onSaved(saved && typeof saved === 'object' ? saved : payload, !isEdit);
        } catch (err) {
            setError(err.message || 'Gagal menyimpan ke Master Material.');
        } finally {
            setSaving(false);
        }
        return undefined;
    };

    const title = TITLES[kind]?.[isEdit ? 'edit' : 'create'] || 'Data Master';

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
                style={{ maxWidth: 540 }}
                onSubmit={save}
            >
                <div className="d-flex align-items-center justify-content-between px-3 py-2 border-bottom">
                    <h2 id="qm-title" className="h6 fw-bold mb-0 text-dark">{title}</h2>
                    <button type="button" className="btn btn-link text-dark p-0 fs-4 lh-1 text-decoration-none" onClick={onClose} aria-label="Tutup popup" disabled={saving}>&times;</button>
                </div>
                <div className="p-3">
                    {!isPipeMaster ? (
                        <div className="row g-2">
                            <div className="col-12 col-sm-6">
                                <label className="form-label small fw-bold mb-1" htmlFor="qm-category">Kategori / Komponen *</label>
                                {kind === 'spec' && !isEdit ? (
                                    <div className="form-control bg-light" aria-readonly="true">{item}</div>
                                ) : (
                                    <input
                                        ref={firstInput}
                                        id="qm-category"
                                        type="text"
                                        className="form-control"
                                        value={form.category}
                                        onChange={set('category')}
                                        placeholder="Pilih atau ketik kategori"
                                        list="qm-category-list"
                                        autoComplete="off"
                                    />
                                )}
                                <datalist id="qm-category-list">
                                    {categorySuggestions.map((c) => <option key={c} value={c} />)}
                                </datalist>
                            </div>
                            <div className="col-12 col-sm-6">
                                <label className="form-label small fw-bold mb-1" htmlFor="qm-code">Standard Code</label>
                                <input
                                    id="qm-code"
                                    type="text"
                                    className="form-control pcm-code"
                                    value={form.code}
                                    onChange={set('code')}
                                    placeholder="Otomatis bila kosong"
                                    autoComplete="off"
                                />
                            </div>
                            <div className="col-12">
                                <label className="form-label small fw-bold mb-1" htmlFor="qm-specification">Material Specification *</label>
                                <input
                                    ref={kind === 'spec' && !isEdit ? firstInput : undefined}
                                    id="qm-specification"
                                    type="text"
                                    className="form-control"
                                    value={form.specification}
                                    onChange={set('specification')}
                                    placeholder="Contoh: ASTM A234 WPB"
                                    autoComplete="off"
                                />
                            </div>
                            <div className="col-12 col-sm-6">
                                <label className="form-label small fw-bold mb-1" htmlFor="qm-material_group">Material Group</label>
                                <input
                                    id="qm-material_group"
                                    type="text"
                                    className="form-control"
                                    value={form.material_group}
                                    onChange={set('material_group')}
                                    placeholder="Carbon Steel / Stainless Steel"
                                    list="qm-group-list"
                                    autoComplete="off"
                                />
                                <datalist id="qm-group-list">
                                    {groupSuggestions.map((g) => <option key={g} value={g} />)}
                                </datalist>
                            </div>
                            <div className="col-12 col-sm-6">
                                <label className="form-label small fw-bold mb-1" htmlFor="qm-schedule">Schedule Default</label>
                                <input
                                    id="qm-schedule"
                                    type="text"
                                    className="form-control"
                                    value={form.schedule}
                                    onChange={set('schedule')}
                                    placeholder="Sch 40 / Sch 80 / RF Flanged"
                                    list="qm-sch-list"
                                    autoComplete="off"
                                />
                                <datalist id="qm-sch-list">
                                    {scheduleSuggestions.map((s) => <option key={s} value={s} />)}
                                </datalist>
                            </div>
                            <div className="col-12 col-sm-6">
                                <label className="form-label small fw-bold mb-1" htmlFor="qm-size_range">Size Range</label>
                                <input
                                    id="qm-size_range"
                                    type="text"
                                    className="form-control"
                                    value={form.size_range}
                                    onChange={set('size_range')}
                                    placeholder='Contoh: 1/2" - 24"'
                                    autoComplete="off"
                                />
                            </div>
                            {isClassedCategory(form.category || item) && classOptions.length > 0 && (
                                <div className="col-12 col-sm-6">
                                    <label className="form-label small fw-bold mb-1" htmlFor="qm-mat_class">Class (Flange / Valve)</label>
                                    <select id="qm-mat_class" className="form-select" value={form.mat_class} onChange={set('mat_class')}>
                                        <option value="">Pilih Class</option>
                                        {classOptions.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                                    </select>
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className="row g-2">
                            <div className="col-12 col-sm-6">
                                <label className="form-label small fw-bold mb-1" htmlFor="qm-nps">Size (NPS) *</label>
                                {kind === 'schedule' && !isEdit ? (
                                    <div className="form-control bg-light" aria-readonly="true">{initialNps}</div>
                                ) : (
                                    <input
                                        ref={firstInput}
                                        id="qm-nps"
                                        type="text"
                                        className="form-control"
                                        value={form.nps}
                                        onChange={set('nps')}
                                        placeholder='Contoh: 4"'
                                        autoComplete="off"
                                    />
                                )}
                            </div>
                            <div className="col-12 col-sm-6">
                                <label className="form-label small fw-bold mb-1" htmlFor="qm-pipe-sch">
                                    Schedule {kind === 'schedule' ? '*' : '(opsional)'}
                                </label>
                                <input
                                    ref={kind === 'schedule' && !isEdit ? firstInput : undefined}
                                    id="qm-pipe-sch"
                                    type="text"
                                    className="form-control"
                                    value={form.schedule}
                                    onChange={set('schedule')}
                                    placeholder="Contoh: Sch 40"
                                    list="qm-pipe-sch-list"
                                    autoComplete="off"
                                />
                                <datalist id="qm-pipe-sch-list">
                                    {scheduleSuggestions.map((s) => <option key={s} value={s} />)}
                                </datalist>
                            </div>
                            <div className="col-6 col-sm-4">
                                <label className="form-label small fw-bold mb-1" htmlFor="qm-dn">DN</label>
                                <input id="qm-dn" type="text" className="form-control" value={form.dn} onChange={set('dn')} placeholder="Contoh: DN 100" />
                            </div>
                            <div className="col-6 col-sm-4">
                                <label className="form-label small fw-bold mb-1" htmlFor="qm-od">OD (mm)</label>
                                <input id="qm-od" type="number" step="0.01" className="form-control" value={form.outer_diameter_mm} onChange={set('outer_diameter_mm')} placeholder="114.30" />
                            </div>
                            <div className="col-6 col-sm-4">
                                <label className="form-label small fw-bold mb-1" htmlFor="qm-wt">WT (mm)</label>
                                <input id="qm-wt" type="number" step="0.01" className="form-control" value={form.wall_thickness_mm} onChange={set('wall_thickness_mm')} placeholder="6.02" />
                            </div>
                            <div className="col-6 col-sm-6">
                                <label className="form-label small fw-bold mb-1" htmlFor="qm-weight">Berat (kg/m)</label>
                                <input id="qm-weight" type="number" step="0.01" className="form-control" value={form.weight_kg_m} onChange={set('weight_kg_m')} placeholder="16.07" />
                            </div>
                            <div className="col-12 col-sm-6">
                                <label className="form-label small fw-bold mb-1" htmlFor="qm-len">Panjang Standar (m)</label>
                                <input id="qm-len" type="number" step="0.01" className="form-control" value={form.standard_length_m} onChange={set('standard_length_m')} placeholder="6" />
                            </div>
                        </div>
                    )}
                    <div className="pcm-cell-sub mt-2">
                        {isPipeMaster ? 'Tersinkron ke Master Diameter & Thickness.' : 'Tersinkron ke Master Material Standard.'}
                    </div>
                    {error && <div className="text-danger small mt-2" role="alert">{error}</div>}
                </div>
                <div className="d-flex justify-content-end gap-2 px-3 py-2 border-top">
                    <button type="button" className="btn btn-outline-secondary btn-sm fw-bold" onClick={onClose} disabled={saving}>Batal</button>
                    <button type="submit" className="btn btn-primary btn-sm fw-bold" disabled={saving}>
                        {saving ? 'Menyimpan...' : (isEdit ? 'Simpan Perubahan' : 'Simpan')}
                    </button>
                </div>
            </form>
        </div>,
        document.body,
    );
}
