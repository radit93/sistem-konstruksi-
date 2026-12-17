import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api, notify } from '../../api';
import { can } from '../../auth';
import { clearFillerMaterialCache, clearJointMasterCache, useJointMasters } from '../ConstructionChecklist';
import { PcmSelect } from '../SearchSelect';
import { backdropProps, useModalDismiss } from '../material/useModalDismiss';
import { QC_PAGE_SIZE, QcPrimaryButton, QcSearch, TablePagination } from './QcLayout';

/** Posisi las WPS, sama dengan SystemParameter::WPS_POSITIONS di server. */
const WPS_POSITIONS = ['1G', '2G', '3G', '4G', '5G', '6G', 'ALL'];

/** Material Group filler, sama dengan CrudController::FILLER_MATERIAL_GROUPS dan form Material Standard Engineering. */
const FILLER_MATERIAL_GROUPS = ['Carbon Steel', 'Stainless Steel', 'Alloy Steel', 'Duplex Steel', 'Structural Steel'];

const dash = (value) => (value === null || value === undefined || value === '' ? '-' : value);
const detail = (row, key) => row.details?.[key];
const thicknessRange = (row) => {
    const min = detail(row, 'thickness_min');
    const max = detail(row, 'thickness_max');
    if ((min ?? '') === '' && (max ?? '') === '') return '-';
    return `${dash(min)} – ${dash(max)}`;
};
const pwhtLabel = (row) => {
    const value = detail(row, 'pwht');
    if (value === true || value === 1) return 'Ya';
    if (value === false || value === 0) return 'Tidak';
    return '-';
};

/** Daftar dari master system_parameters (Welder, Inspector QC, WPS). */
const systemParameter = (category) => ({
    endpoint: '/system-parameters',
    matches: (row) => row.category === category,
    keyOf: (row) => row.name,
    buildBody: (form) => buildBody(category, form),
    showStatus: true,
});

/**
 * Konfigurasi per daftar. Kategori sama dengan system_parameters dan
 * CrudController::QC_ADDABLE_MASTER_CATEGORIES (server menolak kategori lain);
 * filler memakai Material Standard kategori Consumable.
 * Field `details.*` disimpan di kolom JSON details (form standar WPS).
 * Placeholder berupa instruksi gaya form Engineering, bukan contoh isian.
 */
const LISTS = {
    welder: {
        ...systemParameter('welder'),
        unit: 'welder',
        addLabel: '+ Welder',
        formTitle: 'Tambah Welder',
        searchPlaceholder: 'Cari welder stamp, keterangan...',
        fields: [
            { key: 'name', label: 'Welder Stamp', placeholder: 'Isi Welder Stamp', required: true, code: true, col: 'col-12' },
            { key: 'description', label: 'Keterangan', placeholder: 'Isi Keterangan Welder', col: 'col-12' },
        ],
        columns: [
            { label: 'Welder Stamp', width: '24%', code: true, render: (row) => row.name },
            { label: 'Keterangan', render: (row) => dash(row.description) },
        ],
    },
    qc_inspector: {
        ...systemParameter('qc_inspector'),
        unit: 'inspector',
        addLabel: '+ Inspector',
        formTitle: 'Tambah Inspector QC',
        searchPlaceholder: 'Cari nama inspector, keterangan...',
        fields: [
            { key: 'name', label: 'Nama Inspector', placeholder: 'Isi Nama Inspector', required: true, col: 'col-12' },
            { key: 'description', label: 'Keterangan', placeholder: 'Isi Keterangan Inspector', col: 'col-12' },
        ],
        columns: [
            { label: 'Nama Inspector', width: '30%', render: (row) => row.name },
            { label: 'Keterangan', render: (row) => dash(row.description) },
        ],
    },
    wps: {
        ...systemParameter('wps'),
        unit: 'WPS',
        addLabel: '+ WPS',
        formTitle: 'Tambah WPS',
        modalSize: 'modal-lg',
        searchPlaceholder: 'Cari nomor WPS, proses las, PQR, filler...',
        fields: [
            { key: 'name', label: 'No. WPS', placeholder: 'Isi Nomor WPS', required: true, code: true, col: 'col-md-8' },
            { key: 'details.revision', label: 'Revisi', placeholder: 'Isi Nomor Revisi', col: 'col-md-4' },
            { key: 'details.process', label: 'Proses Las', placeholder: 'Pilih Proses Las', required: true, col: 'col-md-6', options: 'welding_process' },
            { key: 'details.pqr_no', label: 'No. PQR Pendukung', placeholder: 'Isi Nomor PQR', col: 'col-md-6' },
            { key: 'details.p_no', label: 'Base Metal (P-No)', placeholder: 'Isi P-No Base Metal', col: 'col-md-6' },
            { key: 'details.filler', label: 'Filler Metal (AWS)', placeholder: 'Isi Klasifikasi Filler Metal', col: 'col-md-6' },
            { key: 'details.thickness_min', label: 'Tebal Min (mm)', placeholder: 'Isi Tebal Minimum', type: 'number', col: 'col-md-6' },
            { key: 'details.thickness_max', label: 'Tebal Maks (mm)', placeholder: 'Isi Tebal Maksimum', type: 'number', col: 'col-md-6' },
            { key: 'details.position', label: 'Posisi Las', placeholder: 'Pilih Posisi Las', col: 'col-md-4', options: WPS_POSITIONS.map((p) => ({ value: p, label: p === 'ALL' ? 'All Position' : p })) },
            { key: 'details.preheat_min_c', label: 'Preheat Min (°C)', placeholder: 'Isi Suhu Preheat', type: 'number', col: 'col-md-4' },
            { key: 'details.pwht', label: 'PWHT', placeholder: 'Pilih PWHT', col: 'col-md-4', options: [{ value: 'true', label: 'Ya' }, { value: 'false', label: 'Tidak' }] },
        ],
        columns: [
            { label: 'No. WPS', code: true, render: (row) => row.name },
            { label: 'Rev', render: (row) => dash(detail(row, 'revision')) },
            { label: 'Proses Las', render: (row) => dash(detail(row, 'process')) },
            { label: 'PQR', render: (row) => dash(detail(row, 'pqr_no')) },
            { label: 'P-No', render: (row) => dash(detail(row, 'p_no')) },
            { label: 'Filler', render: (row) => dash(detail(row, 'filler')) },
            { label: 'Tebal (mm)', render: thicknessRange },
            { label: 'Posisi', render: (row) => dash(detail(row, 'position')) },
            { label: 'Preheat (°C)', render: (row) => dash(detail(row, 'preheat_min_c')) },
            { label: 'PWHT', render: pwhtLabel },
        ],
    },
    filler: {
        endpoint: '/material-standards',
        matches: (row) => String(row.category || '').toLowerCase() === 'consumable',
        keyOf: (row) => row.code,
        // Server melengkapi source AWS dan rating/class N/A seperti filler bawaan.
        buildBody: (form) => ({
            category: 'Consumable',
            code: form.code.trim(),
            specification: form.specification.trim(),
            material_group: form.material_group,
            size_range: form.size_range.trim() || null,
            description: form.description.trim() || null,
        }),
        showStatus: false,
        unit: 'filler',
        addLabel: '+ Filler',
        formTitle: 'Tambah Filler Material',
        modalSize: 'modal-lg',
        searchPlaceholder: 'Cari kode filler, spesifikasi, material group...',
        fields: [
            { key: 'code', label: 'Kode Filler', placeholder: 'Isi Kode Filler', required: true, code: true, col: 'col-md-6' },
            { key: 'specification', label: 'Spesifikasi AWS', placeholder: 'Isi Spesifikasi AWS', required: true, col: 'col-md-6' },
            { key: 'material_group', label: 'Material Group', placeholder: 'Pilih Material Group', required: true, col: 'col-md-6', options: FILLER_MATERIAL_GROUPS.map((g) => ({ value: g, label: g })) },
            { key: 'size_range', label: 'Range Diameter (mm)', placeholder: 'Isi Range Diameter', col: 'col-md-6' },
            { key: 'description', label: 'Keterangan', placeholder: 'Isi Keterangan Filler', col: 'col-12' },
        ],
        columns: [
            { label: 'Kode Filler', code: true, render: (row) => row.code },
            { label: 'Spesifikasi AWS', render: (row) => dash(row.specification) },
            { label: 'Material Group', render: (row) => dash(row.material_group) },
            { label: 'Diameter', render: (row) => dash(row.size_range) },
            { label: 'Keterangan', wrap: true, render: (row) => dash(row.description) },
        ],
    },
};

const emptyForm = (fields) => Object.fromEntries(fields.map((field) => [field.key, '']));

/** Ubah isian form datar menjadi body API: name, description, dan details.* untuk WPS. */
function buildBody(category, form) {
    const body = { category, is_active: true };
    const details = {};
    Object.entries(form).forEach(([key, raw]) => {
        const value = String(raw ?? '').trim();
        if (!key.startsWith('details.')) {
            body[key] = value || null;
            return;
        }
        if (value === '') return;
        const name = key.slice('details.'.length);
        if (name === 'pwht') details[name] = value === 'true';
        else if (['thickness_min', 'thickness_max', 'preheat_min_c'].includes(name)) details[name] = Number(value);
        else details[name] = value;
    });
    if (category === 'wps') body.details = details;
    return body;
}

/**
 * Welder List / Inspector List / WPS List / Filler List QA/QC: lihat data yang
 * sudah terdaftar dan daftarkan yang baru. Ubah, nonaktifkan, dan hapus tetap
 * lewat Master Parameter (admin) atau Material Standard (Engineer)
 * (keputusan user 2026-12-17).
 *
 * @param {{ user: object, list: 'welder' | 'qc_inspector' | 'wps' | 'filler' }} props
 */
export function QcMasterList({ user, list }) {
    const config = LISTS[list];
    const canAdd = can(user, 'inspection.write');
    const masters = useJointMasters();
    const [rows, setRows] = useState(null); // null = sedang memuat
    const [loadError, setLoadError] = useState('');
    const [search, setSearch] = useState('');
    const [page, setPage] = useState(1);
    const [form, setForm] = useState(null); // isian form tambah saat terbuka
    const [formError, setFormError] = useState('');
    const [saving, setSaving] = useState(false);

    const load = useCallback(async () => {
        setLoadError('');
        try {
            const data = (await api.get(config.endpoint)) || [];
            setRows(data
                .filter(config.matches)
                .sort((a, b) => String(config.keyOf(a)).localeCompare(String(config.keyOf(b)), undefined, { numeric: true })));
        } catch (err) {
            setLoadError(err.message || `Daftar ${config.unit} tidak dapat dimuat.`);
            setRows([]);
        }
    }, [config]);

    useEffect(() => {
        load();
    }, [load]);

    const shown = useMemo(() => {
        const q = search.trim().toLowerCase();
        const all = rows || [];
        if (!q) return all;
        return all.filter((row) => [
            config.keyOf(row), row.description, row.specification, row.material_group, ...Object.values(row.details || {}),
        ].some((value) => String(value ?? '').toLowerCase().includes(q)));
    }, [rows, search, config]);

    useEffect(() => {
        setPage(1);
    }, [search]);

    const totalPages = Math.max(1, Math.ceil(shown.length / QC_PAGE_SIZE));
    const safePage = Math.min(page, totalPages);
    const paged = shown.slice((safePage - 1) * QC_PAGE_SIZE, safePage * QC_PAGE_SIZE);

    const closeForm = () => {
        if (!saving) setForm(null);
    };
    useModalDismiss(Boolean(form), closeForm);

    const optionsOf = (field) => (typeof field.options === 'string' ? masters?.[field.options] || [] : field.options);
    const setField = (key) => (event) => setForm((prev) => ({ ...prev, [key]: event.target.value }));

    const submit = async (event) => {
        event.preventDefault();
        setSaving(true);
        setFormError('');
        try {
            const body = config.buildBody(form);
            const saved = await api.post(config.endpoint, body);
            // Initial Check dan form joint memakai cache master; kosongkan supaya data baru langsung bisa dipilih.
            clearJointMasterCache();
            clearFillerMaterialCache();
            notify(`${config.keyOf(saved || body)} terdaftar.`);
            setForm(null);
            setSearch('');
            load();
        } catch (err) {
            setFormError(err.message || 'Data gagal disimpan.');
        } finally {
            setSaving(false);
        }
    };

    const renderField = (field) => {
        const id = `qc-master-${field.key.replace('.', '-')}`;
        const options = field.options ? optionsOf(field) : null;
        return (
            <div key={field.key} className={`col-12 ${field.col}`}>
                <label className="form-label pcm-form-label" htmlFor={id}>
                    {field.label}{field.required && <span className="text-danger"> *</span>}
                </label>
                {options ? (
                    <PcmSelect
                        id={id}
                        required={field.required}
                        value={form[field.key]}
                        onChange={setField(field.key)}
                        placeholder={field.placeholder}
                        searchable={options.length > 8}
                        emptyText={`Belum ada ${field.label}`}
                    >
                        <option value="">{field.placeholder}</option>
                        {options.map((opt) => (
                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                    </PcmSelect>
                ) : (
                    <input
                        id={id}
                        className={field.code ? 'form-control pcm-code' : 'form-control'}
                        type={field.type || 'text'}
                        min={field.type === 'number' ? 0 : undefined}
                        step={field.type === 'number' ? 'any' : undefined}
                        required={field.required}
                        maxLength={field.type === 'number' ? undefined : 128}
                        autoFocus={field.key === 'name'}
                        placeholder={field.placeholder}
                        value={form[field.key]}
                        onChange={setField(field.key)}
                    />
                )}
            </div>
        );
    };

    return (
        <div className="container-fluid px-0 px-md-4 py-3 py-md-4">
            <div className="d-flex flex-wrap align-items-center gap-3 mb-4">
                <QcSearch value={search} onChange={setSearch} placeholder={config.searchPlaceholder} />
                {canAdd && (
                    <QcPrimaryButton onClick={() => { setForm(emptyForm(config.fields)); setFormError(''); }}>
                        {config.addLabel}
                    </QcPrimaryButton>
                )}
            </div>

            {form && (
                <div className="modal show d-block pcm-modal" tabIndex="-1" aria-labelledby="qc-master-form-title" {...backdropProps(closeForm)}>
                    <div className={`modal-dialog modal-dialog-centered modal-dialog-scrollable ${config.modalSize || ''}`.trim()}>
                        <form className="modal-content" onSubmit={submit}>
                            <div className="modal-header py-3 px-4">
                                <h2 className="h5 fw-bold mb-0" id="qc-master-form-title" style={{ color: 'var(--pcm-ink)' }}>{config.formTitle}</h2>
                                <button type="button" className="btn-close" aria-label="Tutup" onClick={closeForm} disabled={saving} />
                            </div>
                            <div className="modal-body px-4">
                                <div className="row g-3">
                                    {config.fields.map(renderField)}
                                </div>
                                {formError && <div className="alert alert-danger py-2 small mt-3 mb-0" role="alert">{formError}</div>}
                            </div>
                            <div className="modal-footer d-flex justify-content-end gap-2">
                                <button type="button" className="btn btn-outline-secondary" onClick={closeForm} disabled={saving}>
                                    Batal
                                </button>
                                <button type="submit" className="btn btn-primary d-inline-flex align-items-center gap-2" disabled={saving} aria-busy={saving}>
                                    {saving && <span className="spinner-border spinner-border-sm" aria-hidden="true" />}
                                    {saving ? 'Menyimpan…' : 'Simpan'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {rows === null ? (
                <div className="pcm-state" role="status">
                    <span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />
                    Memuat daftar {config.unit}...
                </div>
            ) : loadError ? (
                <div className="alert alert-danger" role="alert">{loadError}</div>
            ) : shown.length === 0 ? (
                <div className="pcm-state">
                    <p className="pcm-state__title">{search ? `Tidak ada ${config.unit} yang cocok` : `Belum ada ${config.unit} terdaftar`}</p>
                    {!search && canAdd && <p className="pcm-state__text">Tekan "{config.addLabel}" untuk mendaftarkan {config.unit} pertama.</p>}
                </div>
            ) : (
                <div className="pcm-card">
                    <div className="table-responsive">
                        <table className="table table-hover align-middle pcm-table mb-0">
                            <thead>
                                <tr>
                                    <th scope="col" className="text-center" style={{ width: '64px' }}><span className="pcm-th-title">No</span></th>
                                    {config.columns.map((col) => (
                                        <th key={col.label} scope="col" style={col.width ? { width: col.width } : undefined}>
                                            <span className="pcm-th-title">{col.label}</span>
                                        </th>
                                    ))}
                                    {config.showStatus && (
                                        <th scope="col" className="text-center" style={{ width: '120px' }}><span className="pcm-th-title">Status</span></th>
                                    )}
                                </tr>
                            </thead>
                            <tbody>
                                {paged.map((row, index) => (
                                    <tr key={row.id}>
                                        <td className="text-center pcm-cell-sub">{(safePage - 1) * QC_PAGE_SIZE + index + 1}</td>
                                        {config.columns.map((col, colIndex) => (
                                            <td
                                                key={col.label}
                                                className={[colIndex === 0 ? 'fw-bold' : 'pcm-cell-sub', col.code ? 'pcm-code' : '', colIndex === 0 || (list !== 'welder' && list !== 'qc_inspector' && !col.wrap) ? 'text-nowrap' : ''].join(' ').trim()}
                                            >
                                                {col.render(row)}
                                            </td>
                                        ))}
                                        {config.showStatus && (
                                            <td className="text-center">
                                                <span className={`pcm-chip pcm-chip--${row.is_active ? 'success' : 'danger'}`}>
                                                    {row.is_active ? 'Aktif' : 'Nonaktif'}
                                                </span>
                                            </td>
                                        )}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <TablePagination page={safePage} totalItems={shown.length} unit={config.unit} onPageChange={setPage} />
                </div>
            )}
        </div>
    );
}
