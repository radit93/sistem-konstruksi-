import React, { useMemo, useState } from 'react';
import { SearchSelect } from '../SearchSelect';
import { buildFlangeClassOptions, hasClassItem, newSheetKey, normalizeSpool, withCurrent } from './DrawingJointSheet';
import { QuickMasterDialog } from './QuickMasterDialog';
import { naturalCompare, parseInch } from './materialCascade';

const FALLBACK_UNITS = ['Box', 'Drum', 'Kilogram', 'Meter', 'Pieces', 'Set'];

const matchOption = (raw, options) => {
    const text = String(raw || '').trim().toLowerCase();
    if (!text) return '';
    return options.find((opt) => String(opt.value || '').trim().toLowerCase() === text)?.value || '';
};

const defaultUnitForCategory = (category, unitOptions) => {
    const c = String(category || '').toLowerCase();
    let preferred = 'Pieces';
    if (c.includes('pipe')) preferred = 'Meter';
    else if (c.includes('gasket') || c.includes('fastener') || c.includes('bolt')) preferred = 'Set';
    return matchOption(preferred, unitOptions) || unitOptions[0]?.value || preferred;
};

const rowSignature = (item) => [
    item.component_type,
    item.material_spec,
    item.size,
    item.schedule,
    hasClassItem(item.component_type) ? item.class : '',
    item.spool_no,
].map((v) => String(v || '').trim().toLowerCase()).join('|');

function FieldLabel({ htmlFor, label, required = false, action = null, hint = '' }) {
    return (
        <div className="d-flex justify-content-between align-items-baseline gap-2 mb-1">
            <label className="form-label pcm-form-label mb-0" htmlFor={htmlFor}>
                {label}
                {required && <span className="text-danger ms-1">*</span>}
            </label>
            {action || (hint ? <span className="pcm-cell-sub" style={{ fontSize: '0.72rem' }}>{hint}</span> : null)}
        </div>
    );
}

function AddLink({ label = '+ Baru', title, disabled, onClick }) {
    return (
        <button
            type="button"
            className="btn btn-link p-0 fw-semibold text-decoration-none flex-shrink-0"
            style={{ fontSize: '0.75rem', lineHeight: 1.2 }}
            title={title}
            aria-label={title}
            disabled={disabled}
            onClick={onClick}
        >
            {label}
        </button>
    );
}

export function IsometricMaterials({
    items,
    setItems,
    standards = [],
    pipeStandards = [],
    systemParameters = [],
    spoolOptions = [],
    canAddMaster = false,
    onMasterAdded,
    loading,
}) {
    const [dialog, setDialog] = useState(null); // { kind: 'item'|'size'|'schedule', rowKey, nps }

    const update = (key, patch) => setItems((rows) => rows.map((row) => row.key === key ? { ...row, ...patch } : row));

    const standardOptions = useMemo(() => (
        (standards || [])
            .map((s) => ({
                value: String(s.id),
                label: [
                    s.category,
                    s.specification,
                    hasClassItem(s.category) && s.class && s.class !== 'N/A' ? s.class : '',
                    s.code ? `(${s.code})` : '',
                ].filter(Boolean).join(' · '),
            }))
            .sort((a, b) => naturalCompare(a.label, b.label))
    ), [standards]);

    const sizeOptions = useMemo(() => (
        Array.from(new Set((pipeStandards || []).map((p) => String(p.nps || '').trim()).filter(Boolean)))
            .sort((a, b) => ((parseInch(a) ?? Number.MAX_SAFE_INTEGER) - (parseInch(b) ?? Number.MAX_SAFE_INTEGER)) || naturalCompare(a, b))
            .map((value) => ({ value, label: value }))
    ), [pipeStandards]);

    const allSchedules = useMemo(() => (
        Array.from(new Set((pipeStandards || []).map((p) => String(p.schedule || '').trim()).filter((s) => s && s !== 'N/A')))
            .sort(naturalCompare)
            .map((value) => ({ value, label: value }))
    ), [pipeStandards]);

    const schedulesForSize = (size) => {
        const clean = String(size || '').trim().toLowerCase();
        if (!clean) return allSchedules;
        const matched = Array.from(new Set(
            (pipeStandards || [])
                .filter((p) => String(p.nps || '').trim().toLowerCase() === clean)
                .map((p) => String(p.schedule || '').trim())
                .filter((s) => s && s !== 'N/A'),
        )).sort(naturalCompare);
        return matched.length ? matched.map((value) => ({ value, label: value })) : allSchedules;
    };

    const flangeClasses = useMemo(() => buildFlangeClassOptions(systemParameters), [systemParameters]);

    const unitOptions = useMemo(() => {
        const fromParam = (systemParameters || [])
            .filter((p) => p.category === 'material_unit' && p.is_active !== false && p.is_active !== 0)
            .sort((a, b) => ((a.sort_order ?? 0) - (b.sort_order ?? 0)) || naturalCompare(a.name, b.name))
            .map((p) => ({ value: p.name, label: p.name }));
        return fromParam.length ? fromParam : FALLBACK_UNITS.map((u) => ({ value: u, label: u }));
    }, [systemParameters]);

    const mergedSpools = useMemo(() => (
        Array.from(new Set([
            ...(spoolOptions || []),
            ...items.map((r) => r.spool_no).filter(Boolean),
        ])).sort(naturalCompare).map((s) => ({ value: s, label: s }))
    ), [spoolOptions, items]);

    const duplicateKeys = useMemo(() => {
        const counts = new Map();
        items.forEach((item) => {
            if (!item.component_type || !item.size) return;
            const sig = rowSignature(item);
            counts.set(sig, (counts.get(sig) || 0) + 1);
        });
        return new Set(items.filter((item) => item.component_type && item.size && counts.get(rowSignature(item)) > 1).map((item) => item.key));
    }, [items]);

    const applyStandard = (rowKey, std, currentItem = {}) => {
        if (!std) return;
        const isClassed = hasClassItem(std.category);
        const schedulePool = schedulesForSize(currentItem.size);
        const autoSchedule = matchOption(std.schedule, schedulePool) || matchOption(std.schedule, allSchedules);
        update(rowKey, {
            material_standard_id: std.id,
            component_type: std.category || '',
            category: std.category || '',
            material_spec: std.specification || std.code || '',
            material_group: std.material_group || 'Carbon Steel',
            schedule: autoSchedule || currentItem.schedule || '',
            class: isClassed ? matchOption(std.class, flangeClasses) : '',
            unit: currentItem.unit || defaultUnitForCategory(std.category, unitOptions),
        });
    };

    const addRow = () => setItems((rows) => [...rows, {
        key: newSheetKey(),
        material_standard_id: '',
        component_type: '',
        category: '',
        material_spec: '',
        material_group: '',
        size: '',
        schedule: '',
        class: '',
        qty: '',
        unit: '',
        spool_no: '',
    }]);

    const duplicateRow = (item) => {
        const copy = { ...item, key: newSheetKey(), bom_id: undefined };
        setItems((rows) => {
            const idx = rows.findIndex((r) => r.key === item.key);
            if (idx === -1) return [...rows, copy];
            return [...rows.slice(0, idx + 1), copy, ...rows.slice(idx + 1)];
        });
    };

    const handleMasterSaved = (saved, created) => {
        if (!dialog) return;
        if (dialog.kind === 'size' || dialog.kind === 'schedule') {
            if (created) onMasterAdded?.('pipe', saved);
            if (dialog.rowKey) {
                const patch = { size: saved.nps || dialog.nps || '' };
                if (saved.schedule && saved.schedule !== 'N/A') patch.schedule = saved.schedule;
                update(dialog.rowKey, patch);
            }
        } else {
            if (created) onMasterAdded?.('material', saved);
            if (dialog.rowKey) {
                const current = items.find((r) => r.key === dialog.rowKey) || {};
                applyStandard(dialog.rowKey, saved, current);
            }
        }
        setDialog(null);
    };

    return (
        <section className="pcm-form-section mt-4">
            <div className="pcm-form-section__title">4. Material Isometric</div>
            <p className="pcm-cell-sub mb-3">
                Pilih dari Master Material &amp; Diameter untuk mencegah salah ketik. Data otomatis sinkron ke BOM dan pilihan joint.
            </p>

            {duplicateKeys.size > 0 && (
                <div className="alert alert-warning py-2 small mb-3" role="status">
                    Ada item material yang identik (komponen, spec, size, sch, class, dan spool sama). Sebaiknya gabungkan jumlahnya (Qty) di satu baris.
                </div>
            )}

            {loading ? (
                <div className="pcm-spec pcm-cell-sub text-center py-3" role="status">Memuat material...</div>
            ) : (
                <div className="d-grid gap-3">
                    {items.length === 0 && (
                        <div className="pcm-spec pcm-cell-sub text-center py-3">
                            Belum ada material. Klik <strong>+ Tambah Material</strong> untuk memilih dari master.
                        </div>
                    )}

                    {items.map((item, index) => {
                        const selectedStd = standards.find((s) => String(s.id) === String(item.material_standard_id));
                        const showClass = hasClassItem(item.component_type) || Boolean(item.class);
                        const stdClassHint = hasClassItem(item.component_type)
                            && selectedStd?.class
                            && selectedStd.class !== 'N/A'
                            && !matchOption(selectedStd.class, flangeClasses)
                            ? selectedStd.class
                            : '';
                        const rowSchedules = schedulesForSize(item.size);
                        const isDup = duplicateKeys.has(item.key);
                        const metaSummary = [item.component_type, item.material_spec, hasClassItem(item.component_type) ? item.class : '', item.material_group].filter(Boolean).join(' · ');

                        return (
                            <div
                                key={item.key}
                                className="border rounded bg-white"
                                style={isDup ? { borderColor: 'var(--pcm-warning)' } : undefined}
                            >
                                <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2 border-bottom">
                                    <div className="d-flex flex-wrap align-items-center gap-2" style={{ minWidth: 0 }}>
                                        <span className="fw-bold text-dark">Item {index + 1}</span>
                                        {metaSummary && (
                                            <span className="pcm-cell-sub text-truncate" style={{ maxWidth: 480 }} title={metaSummary}>
                                                {metaSummary}
                                            </span>
                                        )}
                                        {isDup && (
                                            <span className="pcm-chip fw-semibold border" style={{ backgroundColor: '#fef3c7', borderColor: '#fcd34d', color: '#92400e', fontSize: '0.6875rem', padding: '0.1rem 0.45rem' }}>
                                                Duplikat
                                            </span>
                                        )}
                                    </div>
                                    <div className="d-flex align-items-center gap-3 flex-shrink-0">
                                        <button
                                            type="button"
                                            className="btn btn-link text-secondary btn-sm p-0 fw-semibold text-decoration-none"
                                            title="Duplikat item ini"
                                            aria-label={`Duplikat item ${index + 1}`}
                                            onClick={() => duplicateRow(item)}
                                        >
                                            Duplikat
                                        </button>
                                        <button
                                            type="button"
                                            className="btn btn-link text-danger btn-sm p-0 fw-bold text-decoration-none"
                                            title="Hapus item ini"
                                            aria-label={`Hapus item ${index + 1}`}
                                            onClick={() => setItems((rows) => rows.filter((r) => r.key !== item.key))}
                                        >
                                            Hapus
                                        </button>
                                    </div>
                                </div>

                                <div className="p-3">
                                    <div className="row g-3">
                                        <div className="col-12 col-md-6">
                                            <FieldLabel
                                                htmlFor={`${item.key}-std`}
                                                label="Material Standard"
                                                required
                                                action={canAddMaster ? (
                                                    <AddLink
                                                        title="Tambah Material Baru ke Master"
                                                        onClick={() => setDialog({ kind: 'item', rowKey: item.key, nps: '' })}
                                                    />
                                                ) : null}
                                            />
                                            <SearchSelect
                                                inputId={`${item.key}-std`}
                                                value={item.material_standard_id ? String(item.material_standard_id) : ''}
                                                options={standardOptions}
                                                ariaLabel={`Material Standard item ${index + 1}`}
                                                placeholder="Cari atau Pilih Material Standard"
                                                emptyText={canAddMaster ? 'Belum ada di master. Klik + Baru di atas.' : 'Tidak ada di Master Material'}
                                                onChange={(id) => {
                                                    const std = standards.find((opt) => String(opt.id) === String(id));
                                                    applyStandard(item.key, std, item);
                                                }}
                                            />
                                            {!item.material_standard_id && !metaSummary && (
                                                <input type="text" className="visually-hidden" required value="" onChange={() => {}} aria-hidden="true" tabIndex={-1} />
                                            )}
                                        </div>

                                        <div className="col-6 col-md-3">
                                            <FieldLabel htmlFor={`${item.key}-qty`} label="Qty" required />
                                            <input
                                                id={`${item.key}-qty`}
                                                className="form-control pcm-code"
                                                type="number"
                                                min="0.01"
                                                step="0.01"
                                                aria-label={`Jumlah item ${index + 1}`}
                                                placeholder="Isi Qty"
                                                value={item.qty ?? ''}
                                                onChange={(e) => update(item.key, { qty: e.target.value })}
                                                required
                                            />
                                        </div>

                                        <div className="col-6 col-md-3">
                                            <FieldLabel htmlFor={`${item.key}-unit`} label="Satuan" required />
                                            <SearchSelect
                                                inputId={`${item.key}-unit`}
                                                value={item.unit || ''}
                                                options={withCurrent(unitOptions, item.unit)}
                                                ariaLabel={`Satuan item ${index + 1}`}
                                                placeholder="Pilih Satuan"
                                                emptyText="Belum ada di Master Parameter > Satuan Material"
                                                onChange={(val) => update(item.key, { unit: val || '' })}
                                            />
                                        </div>

                                        <div className="col-6 col-md-3">
                                            <FieldLabel
                                                htmlFor={`${item.key}-size`}
                                                label="Size (NPS)"
                                                required
                                                action={canAddMaster ? (
                                                    <AddLink
                                                        title="Tambah Size (NPS) Baru ke Master"
                                                        onClick={() => setDialog({ kind: 'size', rowKey: item.key, nps: '' })}
                                                    />
                                                ) : null}
                                            />
                                            <SearchSelect
                                                inputId={`${item.key}-size`}
                                                value={item.size || ''}
                                                options={withCurrent(sizeOptions, item.size)}
                                                ariaLabel={`Size item ${index + 1}`}
                                                placeholder="Pilih Size"
                                                emptyText={canAddMaster ? 'Klik + Baru untuk tambah Size' : 'Belum ada di Master Diameter'}
                                                onChange={(val) => update(item.key, { size: val || '' })}
                                            />
                                        </div>

                                        <div className="col-6 col-md-3">
                                            <FieldLabel
                                                htmlFor={`${item.key}-schedule`}
                                                label="Schedule"
                                                action={canAddMaster ? (
                                                    <AddLink
                                                        title={item.size ? `Tambah Schedule untuk ${item.size}` : 'Pilih Size dulu'}
                                                        disabled={!item.size}
                                                        onClick={() => setDialog({ kind: 'schedule', rowKey: item.key, nps: item.size })}
                                                    />
                                                ) : null}
                                            />
                                            <SearchSelect
                                                inputId={`${item.key}-schedule`}
                                                value={item.schedule || ''}
                                                options={withCurrent(rowSchedules, item.schedule)}
                                                ariaLabel={`Schedule item ${index + 1}`}
                                                placeholder="Pilih Schedule"
                                                emptyText={canAddMaster && item.size ? 'Klik + Baru untuk tambah Schedule' : 'Pilih Size dulu'}
                                                onChange={(val) => update(item.key, { schedule: val || '' })}
                                            />
                                        </div>

                                        <div className="col-6 col-md-3">
                                            <FieldLabel
                                                htmlFor={`${item.key}-class`}
                                                label="Class"
                                                hint={stdClassHint}
                                            />
                                            {showClass ? (
                                                <SearchSelect
                                                    inputId={`${item.key}-class`}
                                                    value={item.class || ''}
                                                    onChange={(value) => update(item.key, { class: value || '' })}
                                                    options={withCurrent(flangeClasses, item.class)}
                                                    placeholder="Pilih Class"
                                                    ariaLabel={`Class item ${index + 1}`}
                                                    emptyText="Belum ada di Master Parameter > Class Flange / Valve"
                                                />
                                            ) : (
                                                <input
                                                    id={`${item.key}-class`}
                                                    type="text"
                                                    className="form-control bg-light text-muted"
                                                    value="-"
                                                    readOnly
                                                    tabIndex={-1}
                                                    disabled
                                                    aria-label={`Class item ${index + 1} tidak berlaku`}
                                                />
                                            )}
                                        </div>

                                        <div className="col-6 col-md-3">
                                            <FieldLabel htmlFor={`${item.key}-spool_no`} label="Spool" />
                                            <SearchSelect
                                                inputId={`${item.key}-spool_no`}
                                                value={item.spool_no || ''}
                                                options={mergedSpools}
                                                allowCustom
                                                ariaLabel={`Spool item ${index + 1}`}
                                                placeholder="Pilih atau Ketik Spool"
                                                emptyText="Ketik nomor spool"
                                                onChange={(val) => update(item.key, { spool_no: normalizeSpool(val) })}
                                            />
                                        </div>
                                    </div>
                                </div>
                            </div>
                        );
                    })}

                    <button
                        type="button"
                        className="btn btn-outline-primary w-100 d-flex align-items-center justify-content-center gap-2 fw-bold py-2"
                        style={{ borderStyle: 'dashed' }}
                        onClick={addRow}
                    >
                        + Tambah Material
                    </button>
                </div>
            )}

            {dialog && (
                <QuickMasterDialog
                    kind={dialog.kind}
                    nps={dialog.nps}
                    materialStandards={standards}
                    pipeStandards={pipeStandards}
                    systemParameters={systemParameters}
                    onSaved={handleMasterSaved}
                    onClose={() => setDialog(null)}
                />
            )}
        </section>
    );
}
