import React, { useMemo, useState } from 'react';
import { showAlert } from '../../confirm';
import { SearchSelect } from '../SearchSelect';
import { buildFlangeClassOptions, hasClassItem, newSheetKey, withCurrent } from './DrawingJointSheet';
import { QuickMasterDialog } from './QuickMasterDialog';
import { naturalCompare, parseInch } from './materialCascade';
import { extractJointNpsOptions, needsManualJointSize } from './tdiCalculator';

const matchOption = (raw, options) => {
    const text = String(raw || '').trim().toLowerCase();
    if (!text) return '';
    return options.find((opt) => String(opt.value || '').trim().toLowerCase() === text)?.value || '';
};

export const sameItemSizeSchSig = (item) => [
    item.component_type,
    item.material_spec,
    item.size,
    item.schedule,
    hasClassItem(item.component_type) ? item.class : '',
].map((v) => String(v || '').trim().toLowerCase()).join('|');

export const findDuplicateIsoMaterials = (items = []) => {
    const groups = new Map();
    (items || []).forEach((item, index) => {
        if (!item.component_type || !item.size) return;
        const sig = sameItemSizeSchSig(item);
        if (!groups.has(sig)) groups.set(sig, []);
        groups.get(sig).push({ item, index });
    });
    return Array.from(groups.values()).filter((g) => g.length > 1);
};

export function FieldLabel({ htmlFor, label, required = false, action = null, hint = '' }) {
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

export function AddLink({ label = '+ Baru', title, disabled, onClick }) {
    return (
        <button
            type="button"
            className="d-inline-flex align-items-center justify-content-center fw-semibold flex-shrink-0"
            style={{
                height: 22,
                padding: '0 4px',
                fontSize: '0.75rem',
                lineHeight: 1,
                border: 0,
                background: 'transparent',
                color: '#1e3a8a',
                cursor: disabled ? 'not-allowed' : 'pointer',
                opacity: disabled ? 0.45 : 1,
            }}
            title={title}
            aria-label={title}
            disabled={disabled}
            onClick={onClick}
        >
            {label}
        </button>
    );
}

export function EditLink({ title, disabled, onClick }) {
    return (
        <button
            type="button"
            className="d-inline-flex align-items-center justify-content-center flex-shrink-0"
            style={{
                width: 22,
                height: 22,
                padding: 0,
                border: 0,
                background: 'transparent',
                color: '#1e3a8a',
                cursor: disabled ? 'not-allowed' : 'pointer',
                opacity: disabled ? 0.45 : 1,
            }}
            title={title}
            aria-label={title}
            disabled={disabled}
            onClick={onClick}
        >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4 12.5-12.5z" />
            </svg>
        </button>
    );
}

export function IsometricMaterials({
    items,
    setItems,
    jointRows = [],
    setJointRows,
    standards = [],
    pipeStandards = [],
    systemParameters = [],
    spoolOptions = [],
    canAddMaster = false,
    onMasterAdded,
    loading,
}) {
    const [dialog, setDialog] = useState(null); // { kind: 'item'|'spec'|'size'|'schedule', item, rowKey, nps }
    const [deleteWarning, setDeleteWarning] = useState('');

    const warnIfDuplicate = (nextRows, targetKey) => {
        const target = nextRows.find((r) => r.key === targetKey);
        if (!target || !target.component_type || !target.size) return;
        const sig = sameItemSizeSchSig(target);
        const otherIdx = nextRows.findIndex((r) => r.key !== targetKey && r.component_type && r.size && sameItemSizeSchSig(r) === sig);
        if (otherIdx !== -1) {
            showAlert(
                `Item "${target.component_type}${target.material_spec ? ` · ${target.material_spec}` : ''}" dengan ukuran (${target.size}) dan schedule (${target.schedule || '-'}) yang sama sudah ada pada Item ${otherIdx + 1}.`,
                {
                    title: 'Duplikasi Material',
                    tone: 'warning',
                    hint: 'Ubah ukuran (NPS) atau schedule agar tidak ganda di BOM.',
                }
            );
        }
    };

    const update = (key, patch) => {
        setDeleteWarning('');
        setItems((rows) => {
            const nextRows = rows.map((row) => (row.key === key ? { ...row, ...patch } : row));
            if ('material_standard_id' in patch || 'component_type' in patch || 'size' in patch || 'schedule' in patch || 'class' in patch) {
                warnIfDuplicate(nextRows, key);
            }
            return nextRows;
        });
        if ('size' in patch && typeof setJointRows === 'function') {
            setJointRows((jRows) => jRows.map((j) => {
                if (j.mat_a_key !== key && j.mat_b_key !== key) return j;
                const nextJ = { ...j };
                if (j.mat_a_key === key) nextJ.mat_a_size = patch.size || '';
                if (j.mat_b_key === key) nextJ.mat_b_size = patch.size || '';
                const opts = extractJointNpsOptions(nextJ);
                if (needsManualJointSize(nextJ)) {
                    nextJ.joint_size = '';
                } else if (opts.length === 1) {
                    nextJ.joint_size = opts[0];
                } else {
                    nextJ.joint_size = '';
                }
                return nextJ;
            }));
        }
    };

    const materialItemOptions = useMemo(() => (
        Array.from(new Set(
            (standards || [])
                .map((s) => String(s.category || '').trim())
                .filter(Boolean)
        ))
            .sort(naturalCompare)
            .map((value) => ({ value, label: value }))
    ), [standards]);

    const standardsForItem = (categoryName) => {
        const clean = String(categoryName || '').trim().toLowerCase();
        if (!clean) return [];
        return (standards || [])
            .filter((s) => String(s.category || '').trim().toLowerCase() === clean)
            .map((s) => ({
                value: String(s.id),
                label: [
                    s.specification,
                    hasClassItem(s.category) && s.class && s.class !== 'N/A' ? s.class : '',
                    s.code ? `(${s.code})` : '',
                ].filter(Boolean).join(' · '),
            }))
            .sort((a, b) => naturalCompare(a.label, b.label));
    };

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

    const duplicateKeys = useMemo(() => {
        const dupSet = new Set();
        findDuplicateIsoMaterials(items).forEach((group) => {
            group.forEach(({ item }) => dupSet.add(item.key));
        });
        return dupSet;
    }, [items]);

    const itemKeySet = useMemo(() => new Set((items || []).map((r) => r.key)), [items]);

    const findOtherSameItem = (item) => {
        if (!item.component_type || !item.size) return null;
        const sig = sameItemSizeSchSig(item);
        return (items || []).find((r) => r.key !== item.key && r.component_type && r.size && sameItemSizeSchSig(r) === sig) || null;
    };

    const findJointsUsingItem = (item) => (jointRows || []).filter((j) => {
        if (j.mat_a_key === item.key || j.mat_b_key === item.key) return true;
        if (!item.component_type || !item.size) return false;
        const sig = sameItemSizeSchSig(item);
        return ['a', 'b'].some((side) => {
            const sideKey = j[`mat_${side}_key`];
            if (sideKey && itemKeySet.has(sideKey)) return false;
            const jItem = j[`mat_${side}_item`];
            const jSpec = j[`mat_${side}_spec`];
            const jSize = j[`mat_${side}_size`];
            const jSch = j[`mat_${side}_sch`];
            const jCls = hasClassItem(jItem) ? j[`mat_${side}_class`] : '';
            const jSig = [jItem, jSpec, jSize, jSch, jCls].map((v) => String(v || '').trim().toLowerCase()).join('|');
            return jSig === sig;
        });
    });

    const selectMaterialItem = (rowKey, nextCategory, currentItem = {}) => {
        const cleanNext = String(nextCategory || '').trim();
        const cleanPrev = String(currentItem.component_type || '').trim();
        if (cleanNext.toLowerCase() === cleanPrev.toLowerCase()) return;
        const isClassed = hasClassItem(cleanNext);
        update(rowKey, {
            component_type: cleanNext,
            category: cleanNext,
            material_standard_id: '',
            material_spec: '',
            material_group: '',
            class: isClassed ? currentItem.class || '' : '',
        });
    };

    const applyStandard = (rowKey, std, currentItem = {}) => {
        if (!std) {
            update(rowKey, {
                material_standard_id: '',
                material_spec: '',
                material_group: '',
                class: '',
            });
            return;
        }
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
        spool_no: '',
    }]);

    const removeRow = (item) => {
        const otherSame = findOtherSameItem(item);
        if (otherSame) {
            if (typeof setJointRows === 'function') {
                setJointRows((rows) => rows.map((j) => {
                    const patch = {};
                    if (j.mat_a_key === item.key) patch.mat_a_key = otherSame.key;
                    if (j.mat_b_key === item.key) patch.mat_b_key = otherSame.key;
                    return Object.keys(patch).length ? { ...j, ...patch } : j;
                }));
            }
            setDeleteWarning('');
            setItems((rows) => rows.filter((r) => r.key !== item.key));
            return;
        }
        const usedJoints = findJointsUsingItem(item);
        if (usedJoints.length > 0) {
            const jointNames = usedJoints
                .map((j, i) => j.joint_no || `Joint #${i + 1}`)
                .slice(0, 5)
                .join(', ');
            const extra = usedJoints.length > 5 ? ` (+${usedJoints.length - 5} lainnya)` : '';
            const msg = `Komponen "${item.component_type || 'Material'}${item.size ? ` (${item.size})` : ''}" tidak bisa dihapus karena masih ada di ${usedJoints.length} joint (${jointNames}${extra}).`;
            setDeleteWarning(`${msg} Hapus atau ganti material pada joint tersebut terlebih dahulu.`);
            showAlert(msg, {
                title: 'Tidak Bisa Menghapus Komponen',
                tone: 'danger',
                hint: 'Hapus atau ganti material pada joint tersebut terlebih dahulu.',
            });
            return;
        }
        setDeleteWarning('');
        setItems((rows) => rows.filter((r) => r.key !== item.key));
    };

    const handleMasterSaved = (saved, created) => {
        if (!dialog) return;
        const isUpdate = dialog.mode === 'edit';
        if (dialog.kind === 'size' || dialog.kind === 'schedule') {
            if (created || isUpdate) onMasterAdded?.('pipe', saved, created);
            if (dialog.rowKey) {
                const patch = { size: saved.nps || dialog.nps || '' };
                if (saved.schedule && saved.schedule !== 'N/A') patch.schedule = saved.schedule;
                update(dialog.rowKey, patch);
            }
        } else {
            if (created || isUpdate) onMasterAdded?.('material', saved, created);
            if (dialog.rowKey) {
                const current = items.find((r) => r.key === dialog.rowKey) || {};
                applyStandard(dialog.rowKey, saved, current);
            }
        }
        setDialog(null);
    };

    const findPipeRecord = (nps, schedule) => {
        const cleanNps = String(nps || '').trim().toLowerCase();
        const cleanSch = String(schedule || '').trim().toLowerCase();
        if (!cleanNps) return null;
        return (pipeStandards || []).find((p) => (
            String(p.nps || '').trim().toLowerCase() === cleanNps
            && (!cleanSch || String(p.schedule || '').trim().toLowerCase() === cleanSch)
        )) || (pipeStandards || []).find((p) => String(p.nps || '').trim().toLowerCase() === cleanNps) || null;
    };

    return (
        <section className="pcm-form-section mt-4">
            <div className="pcm-form-section__title">4. Material Isometric</div>
            <p className="pcm-cell-sub mb-3">
                Pilih dari Master Material &amp; Diameter untuk mencegah salah ketik. Qty &amp; satuan wajib diisi di menu <strong>Bill of Materials</strong>.
            </p>

            {duplicateKeys.size > 0 && (
                <div className="alert alert-warning py-2 small mb-3" role="alert">
                    Duplikasi data: ada item material yang diinput sama 2x dengan ukuran (NPS) dan schedule yang sama. Ubah ukuran/schedule atau hapus salah satu agar tidak ganda di BOM.
                </div>
            )}

            {deleteWarning && (
                <div className="alert alert-danger py-2 small mb-3 d-flex align-items-center justify-content-between gap-2" role="alert">
                    <span>{deleteWarning}</span>
                    <button type="button" className="btn-close btn-sm" aria-label="Tutup peringatan" onClick={() => setDeleteWarning('')} />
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
                        const effectiveItem = item.component_type || selectedStd?.category || '';
                        const itemStdOptions = standardsForItem(effectiveItem);
                        const stdValue = item.material_standard_id
                            ? String(item.material_standard_id)
                            : (item.material_spec ? `legacy:${item.material_spec}` : '');
                        const resolvedStdOptions = (!item.material_standard_id && item.material_spec)
                            ? [{ value: `legacy:${item.material_spec}`, label: item.material_spec }, ...itemStdOptions]
                            : itemStdOptions;
                        const showClass = hasClassItem(effectiveItem) || Boolean(item.class);
                        const stdClassHint = hasClassItem(effectiveItem)
                            && selectedStd?.class
                            && selectedStd.class !== 'N/A'
                            && !matchOption(selectedStd.class, flangeClasses)
                            ? selectedStd.class
                            : '';
                        const rowSchedules = schedulesForSize(item.size);
                        const isDup = duplicateKeys.has(item.key);
                        const hasOtherSame = Boolean(findOtherSameItem(item));
                        const usedJointCount = findJointsUsingItem(item).length;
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
                                        {usedJointCount > 0 && (
                                            <span className="pcm-chip fw-semibold border" style={{ backgroundColor: '#eff6ff', borderColor: '#bfdbfe', color: '#1e40af', fontSize: '0.6875rem', padding: '0.1rem 0.45rem' }}>
                                                Dipakai di {usedJointCount} Joint
                                            </span>
                                        )}
                                    </div>
                                    <div className="d-flex align-items-center gap-3 flex-shrink-0">
                                        <button
                                            type="button"
                                            className="btn btn-link text-danger btn-sm p-0 fw-bold text-decoration-none"
                                            title={!hasOtherSame && usedJointCount > 0 ? `Tidak bisa dihapus: masih dipakai di ${usedJointCount} joint` : 'Hapus item ini'}
                                            aria-label={`Hapus item ${index + 1}`}
                                            onClick={() => removeRow(item)}
                                        >
                                            Hapus
                                        </button>
                                    </div>
                                </div>

                                <div className="p-3">
                                    <div className="row g-3">
                                        <div className="col-12 col-md-6">
                                            <FieldLabel
                                                htmlFor={`${item.key}-item`}
                                                label="Material Item"
                                                required
                                                action={canAddMaster ? (
                                                    <AddLink
                                                        title="Tambah Material Baru ke Master"
                                                        onClick={() => setDialog({ kind: 'item', mode: 'create', rowKey: item.key, nps: '' })}
                                                    />
                                                ) : null}
                                            />
                                            <SearchSelect
                                                inputId={`${item.key}-item`}
                                                value={effectiveItem}
                                                options={withCurrent(materialItemOptions, effectiveItem)}
                                                ariaLabel={`Material Item ${index + 1}`}
                                                placeholder="Pilih Material Item"
                                                emptyText={canAddMaster ? 'Belum ada di master. Klik + Baru di atas.' : 'Tidak ada di Master Material'}
                                                onChange={(val) => selectMaterialItem(item.key, val, item)}
                                            />
                                        </div>

                                        <div className="col-12 col-md-6">
                                            <FieldLabel
                                                htmlFor={`${item.key}-std`}
                                                label="Standard"
                                                required
                                                action={canAddMaster ? (
                                                    <span className="d-inline-flex align-items-center gap-1">
                                                        <AddLink
                                                            title={effectiveItem ? `Tambah Standard baru untuk ${effectiveItem}` : 'Tambah Material & Standard Baru ke Master'}
                                                            onClick={() => setDialog({ kind: effectiveItem ? 'spec' : 'item', mode: 'create', item: effectiveItem, rowKey: item.key, nps: '' })}
                                                        />
                                                        {selectedStd && (
                                                            <EditLink
                                                                title={`Edit Master ${selectedStd.code || selectedStd.specification}`}
                                                                onClick={() => setDialog({ kind: 'item', mode: 'edit', initialRecord: selectedStd, rowKey: item.key, nps: '' })}
                                                            />
                                                        )}
                                                    </span>
                                                ) : null}
                                            />
                                            <SearchSelect
                                                inputId={`${item.key}-std`}
                                                value={stdValue}
                                                options={resolvedStdOptions}
                                                disabled={!effectiveItem}
                                                ariaLabel={`Standard item ${index + 1}`}
                                                placeholder={effectiveItem ? 'Pilih Standard' : 'Pilih Material'}
                                                emptyText={canAddMaster ? 'Belum ada standard untuk item ini. Klik + Baru di atas.' : 'Tidak ada di Master Material'}
                                                onChange={(id) => {
                                                    const std = standards.find((opt) => String(opt.id) === String(id));
                                                    applyStandard(item.key, std, item);
                                                }}
                                            />
                                            {!item.material_standard_id && !metaSummary && (
                                                <input type="text" className="visually-hidden" required value="" onChange={() => {}} aria-hidden="true" tabIndex={-1} />
                                            )}
                                        </div>

                                        <div className="col-12 col-md-4">
                                            <FieldLabel
                                                htmlFor={`${item.key}-size`}
                                                label="Size (NPS)"
                                                required
                                                action={canAddMaster ? (
                                                    <span className="d-inline-flex align-items-center gap-1">
                                                        <AddLink
                                                            title="Tambah Size (NPS) Baru ke Master"
                                                            onClick={() => setDialog({ kind: 'size', mode: 'create', rowKey: item.key, nps: '' })}
                                                        />
                                                        {(() => {
                                                            const rec = findPipeRecord(item.size, item.schedule);
                                                            return rec ? (
                                                                <EditLink
                                                                    title={`Edit Master Size ${rec.nps}`}
                                                                    onClick={() => setDialog({ kind: 'size', mode: 'edit', initialRecord: rec, rowKey: item.key, nps: item.size })}
                                                                />
                                                            ) : null;
                                                        })()}
                                                    </span>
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

                                        <div className="col-12 col-md-4">
                                            <FieldLabel
                                                htmlFor={`${item.key}-schedule`}
                                                label="Schedule"
                                                action={canAddMaster ? (
                                                    <span className="d-inline-flex align-items-center gap-1">
                                                        <AddLink
                                                            title={item.size ? `Tambah Schedule untuk ${item.size}` : 'Tambah Size & Schedule Baru'}
                                                            onClick={() => setDialog({ kind: item.size ? 'schedule' : 'size', mode: 'create', rowKey: item.key, nps: item.size })}
                                                        />
                                                        {(() => {
                                                            const rec = item.size && item.schedule ? findPipeRecord(item.size, item.schedule) : null;
                                                            return rec ? (
                                                                <EditLink
                                                                    title={`Edit Master Schedule ${rec.nps} ${rec.schedule}`}
                                                                    onClick={() => setDialog({ kind: 'schedule', mode: 'edit', initialRecord: rec, rowKey: item.key, nps: item.size })}
                                                                />
                                                            ) : null;
                                                        })()}
                                                    </span>
                                                ) : null}
                                            />
                                            <SearchSelect
                                                inputId={`${item.key}-schedule`}
                                                value={item.schedule || ''}
                                                options={withCurrent(rowSchedules, item.schedule)}
                                                ariaLabel={`Schedule item ${index + 1}`}
                                                placeholder="Pilih Schedule"
                                                emptyText={canAddMaster && item.size ? 'Klik + Baru untuk menambahkan Schedule' : 'Pilih Size terlebih dahulu'}
                                                onChange={(val) => update(item.key, { schedule: val || '' })}
                                            />
                                        </div>

                                        <div className="col-12 col-md-4">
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
                    mode={dialog.mode || 'create'}
                    initialRecord={dialog.initialRecord || null}
                    item={dialog.item || ''}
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
