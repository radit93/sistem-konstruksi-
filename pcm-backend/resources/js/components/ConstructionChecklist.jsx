import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { localDate, toDateInput } from '../dates';
import { PcmSelect } from './SearchSelect';

/**
 * Bagian bersama form Construction (FabricationTab & FieldErectionTab):
 * checklist fit-up QC, parameter pengelasan, dan repair tracking.
 *
 * Daftar namanya mengikuti migration:
 *   - 2026_11_05_070447_add_construction_checklist_fields_to_joints_table (fitup_*, welding_process, dst.)
 *   - 2026_11_05_070723_add_repair_tracking_fields_to_joints_table        (repair_*)
 */
export const constructionFieldNames = [
    'fitup_alignment',
    'fitup_root_gap',
    'fitup_bevel',
    'fitup_hi_low',
    'fitup_tack_weld',
    'fitup_inspector',
    'fitup_inspection_date',
    'welding_process',
    'filler_material',
    'preheat',
    'interpass_temperature',
    'construction_remarks',
    'repair_no',
    'repair_defect',
    'repair_method',
    'repair_welder',
    'repair_date',
    'repair_status',
    'repair_cycle',
    'repair_remarks'
];

/** Nilai kosong seluruh field construction, dipakai saat inisialisasi modal. */
export const emptyConstructionFields = constructionFieldNames.reduce((acc, name) => {
    acc[name] = '';
    return acc;
}, {});

/** Ambil nilai field construction dari data joint ke form modal (null dibaca ''). */
export const pickConstructionFields = (joint) => constructionFieldNames.reduce((acc, name) => {
    acc[name] = (joint?.[name] ?? '');
    return acc;
}, {});

/** NPS konsisten dengan master: "4.00" (decimal cast) -> 4", 2.5 -> 2-1/2". */
export const formatNps = (raw) => {
    if (raw === null || raw === undefined || raw === '') return '';
    const inch = Number(raw);
    if (!Number.isFinite(inch)) return String(raw);
    const whole = Math.floor(inch);
    const eighth = Math.round((inch - whole) * 8);
    if (eighth === 0) return `${whole}"`;
    if (eighth === 8) return `${whole + 1}"`;
    const marks = ['', '1/8', '1/4', '3/8', '1/2', '5/8', '3/4', '7/8'];
    return whole > 0 ? `${whole}-${marks[eighth]}"` : `${marks[eighth]}"`;
};

/** Kolom "Spec & Size": kedua spec joint + ukuran NPS format master. */
export const formatJointSpec = (j) => {
    const parts = [];
    if (j.spec_a || j.spec_b) parts.push(j.spec_a || j.spec_b);
    if (j.spec_a && j.spec_b && j.spec_a !== j.spec_b) parts.push(j.spec_b);
    const size = formatNps(j.size_in);
    if (size) parts.push(size);
    return parts.join(' · ');
};

/** repair_status: OPEN (masih berjalan) / CLOSED (selesai). */
export const REPAIR_STATUS_OPTIONS = ['OPEN', 'CLOSED'];

/** Label status joint yang dipakai dropdown transisi. */
export const JOINT_STATUS_LABELS = {
    PLANNED: 'PLANNED (Terdaftar)',
    RECEIVED: 'RECEIVED (Material Diterima)',
    ISSUED: 'ISSUED (Siap Fabrikasi)',
    FITUP_OK: 'FITUP_OK (Fit-up Selesai)',
    WELDED: 'WELDED (Pengelasan Selesai)',
    VISUAL_OK: 'VISUAL_OK (Visual QC Lolos)',
    NDT_OK: 'NDT_OK (NDT Lolos)',
    REPAIR: 'REPAIR (Perbaikan Defect)',
    TESTED: 'TESTED (Hydrotest)',
};

/**
 * Status yang boleh dipilih untuk joint ini. Server mengirim
 * `allowed_transitions` sesuai role dan tahap joint; frontend tidak boleh
 * menawarkan status yang akan ditolak backend (T-01).
 */
export const jointStatusOptions = (joint) => {
    const current = joint?.status || 'PLANNED';
    const allowed = Array.isArray(joint?.allowed_transitions) ? joint.allowed_transitions : [];

    return [current, ...allowed.filter((status) => status !== current)];
};

/**
 * Filler material diambil dari master Material Standard kategori Consumable
 * supaya nilainya tidak diketik bebas. Cache modul-level: satu request per
 * sesi browser, dipakai bersama oleh Shop, Fill, dan Field Erection.
 */
let fillerMaterialCache = null;

/** Dipanggil setelah Filler List QA/QC menambah filler supaya pilihan baru langsung muncul. */
export function clearFillerMaterialCache() {
    fillerMaterialCache = null;
}

export async function loadFillerMaterials() {
    if (fillerMaterialCache) {
        return fillerMaterialCache;
    }

    const data = await api.get('/material-standards');
    fillerMaterialCache = (Array.isArray(data) ? data : [])
        .filter((standard) => String(standard.category || '').toLowerCase() === 'consumable')
        .map((standard) => String(standard.code || '').trim())
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b));

    return fillerMaterialCache;
}

/** D-9 (b): fit-up disetujui QA/QC bila status sudah FITUP_OK ke atas atau joint sedang repair. */
const FITUP_APPROVED_STATUSES = ['FITUP_OK', 'WELDED', 'VISUAL_OK', 'NDT_OK', 'TESTED', 'REINSTATED', 'REPAIR'];
export const isFitupApprovedJoint = (joint) => FITUP_APPROVED_STATUSES.includes(String(joint?.status || '').toUpperCase());

/** Teks status pengajuan fit-up untuk Fabrication. */
export const fitupQcLabel = (joint) => {
    if (isFitupApprovedJoint(joint)) return 'Disetujui QC';
    if (joint?.fitup_qc_status === 'REJECTED') return `Ditolak QC${joint.fitup_qc_note ? `: ${joint.fitup_qc_note}` : ''}`;
    return joint?.fit_date ? 'Menunggu persetujuan QC' : 'Belum diajukan (isi Tanggal Fit-Up)';
};

export const repairStatusOf = (joint) => {
    if (!joint?.repair_no) return '';
    return joint.repair_status || 'OPEN';
};

/** Persentase progres: joint NDT_OK / TESTED sebagai selesai. */
export const constructionProgress = (items) => {
    const total = (items || []).length;
    const completed = (items || []).filter(j => ['NDT_OK', 'TESTED'].includes(j.status)).length;
    const percent = total ? Math.round((completed / total) * 100) : 0;
    return { total, completed, percent };
};

export const constructionStats = (items) => {
    const all = items || [];
    const repairs = all.filter(j => j.repair_no);
    const openRepairs = repairs.filter(j => repairStatusOf(j) === 'OPEN');
    const progress = constructionProgress(all);
    return { ...progress, repairTotal: repairs.length, repairOpen: openRepairs.length, repairClosed: repairs.length - openRepairs.length };
};

/** Satu blok kartu KPI: TOTAL, PROGRES %, REPAIR OPEN, REPAIR CLOSED. */
export function ConstructionKpiCards({ items, readyLabel = 'READY HYDROTEST', scopeNote = 'Pada project aktif' }) {
    const stats = constructionStats(items);
    return (
        <div className="row g-3 mb-4">
            <div className="col-6 col-lg-3">
                <div className="pcm-tile">
                    <span className="pcm-tile__label">Total Joint</span>
                    <strong className="pcm-tile__value pcm-tile__value--primary">
                        {stats.total}
                        <span className="pcm-tile__unit">joint</span>
                    </strong>
                    <span className="pcm-cell-sub">{scopeNote}</span>
                </div>
            </div>
            <div className="col-6 col-lg-3">
                <div className="pcm-tile">
                    <span className="pcm-tile__label">Progres Selesai</span>
                    <strong className="pcm-tile__value">
                        {stats.percent}%
                    </strong>
                    <span className="pcm-cell-sub">{stats.completed} dari {stats.total} joint lolos NDT / Tes</span>
                </div>
            </div>
            <div className="col-6 col-lg-3">
                <div className="pcm-tile">
                    <span className="pcm-tile__label">Repair Terbuka</span>
                    <strong className={`pcm-tile__value${stats.repairOpen > 0 ? ' pcm-tile__value--warning' : ''}`}>
                        {stats.repairOpen}
                        <span className="pcm-tile__unit">joint</span>
                    </strong>
                    <span className="pcm-cell-sub">Dari {stats.repairTotal} total repair</span>
                </div>
            </div>
            <div className="col-6 col-lg-3">
                <div className="pcm-tile">
                    <span className="pcm-tile__label">Repair Selesai</span>
                    <strong className="pcm-tile__value">
                        {stats.repairClosed}
                        <span className="pcm-tile__unit">joint</span>
                    </strong>
                    <span className="pcm-cell-sub">{readyLabel}</span>
                </div>
            </div>
        </div>
    );
}

/** Header kolom payload CSV untuk unduhan data konstruksi (Shop/Field). */
export const constructionExportRows = (items, title = 'Data Fabrication') => {
    const header = ['Seq', 'Spool No', 'Line No', 'Drawing No', 'Komponen', 'Spec & Size', 'Welder', 'Tgl Fit-up', 'Tgl Weld', 'Status', 'No. Repair', 'Status Repair', 'Defect', 'Metode Repair', 'Welder Repair', 'Tgl Repair'];
    const body = (items || []).map(j => ([
        j.seq || '', j.spool_no || '', j.line_no || '', j.drawing_no || '',
        `${j.item_a || ''} -> ${j.item_b || ''}`.trim(), formatJointSpec(j),
        j.welder || '', toDateInput(j.fit_date), toDateInput(j.weld_date), j.status || '',
        j.repair_no || '', j.repair_no ? repairStatusOf(j) : '',
        j.repair_defect || '', j.repair_method || '', j.repair_welder || '', j.repair_date || ''
    ]));
    const stamp = localDate();
    const lines = [`${title}; diekspor ${stamp}`, header.join(','), ...body.map(row => row.map(cell => `"${String(cell).replaceAll('"', '""')}"`).join(','))];
    return lines.join('\n');
};

export function downloadConstructionCsv(items, filename, title) {
    const csv = constructionExportRows(items, title);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
}

const QC_VALUE_OPTIONS = ['OK', 'ENGINEER', 'N/A'];

/**
 * Master Parameter untuk kolom joint: welder, WPS, proses las, dan
 * inspector QC. Server menolak nilai di luar master (validateJointMasters),
 * jadi dropdown ini adalah satu-satunya sumber pilihan. Cache modul-level:
 * satu request per sesi browser untuk Shop, Fill, dan Field Erection.
 */
export const JOINT_MASTER_CATEGORIES = {
    welder: 'Welder',
    wps: 'WPS',
    welding_process: 'Proses Las',
    qc_inspector: 'Inspector QC'
};

let jointMasterCache = null;

/** Dipanggil setelah Master Parameter disimpan supaya pilihan baru langsung muncul. */
export function clearJointMasterCache() {
    jointMasterCache = null;
}

export async function loadJointMasters() {
    if (jointMasterCache) {
        return jointMasterCache;
    }

    const data = await api.get('/system-parameters');
    const rows = Array.isArray(data) ? data : (data?.data || []);
    const grouped = Object.keys(JOINT_MASTER_CATEGORIES).reduce((acc, key) => ({ ...acc, [key]: [] }), {});

    rows
        .filter((row) => grouped[row.category] && row.is_active !== false && row.is_active !== 0)
        .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || String(a.name).localeCompare(String(b.name)))
        .forEach((row) => {
            grouped[row.category].push({
                value: row.name,
                label: row.description ? `${row.name} (${row.description})` : row.name
            });
        });

    jointMasterCache = grouped;
    return grouped;
}

export function useJointMasters() {
    const [masters, setMasters] = useState(null);

    useEffect(() => {
        let alive = true;
        loadJointMasters()
            .then((data) => {
                if (alive) setMasters(data);
            })
            .catch(() => {
                if (alive) setMasters({});
            });
        return () => {
            alive = false;
        };
    }, []);

    return masters;
}

/**
 * Isian yang ditentukan QA/QC di lembar QC isometrik (Welder Stamp, Method,
 * Fit Up Date): di layar Fabrication hanya ditampilkan.
 */
export function QcOwnedValue({ label, value, className = 'mb-0' }) {
    return (
        <div className={className}>
            <label className="form-label small fw-semibold">{label}</label>
            <div className="d-flex align-items-center gap-2">
                <div className="form-control bg-light pcm-code text-truncate" aria-readonly="true">{value || '-'}</div>
                <span className="pcm-chip pcm-chip--neutral flex-shrink-0" title="Ditentukan QA/QC">QA/QC</span>
            </div>
        </div>
    );
}

/**
 * Dropdown satu kategori master. Nilai lama yang belum terdaftar tetap
 * tampil sebagai "(data lama)" supaya tidak hilang saat joint disimpan.
 */
export function MasterSelect({ category, label, value, onChange, masters, disabled = false, className = 'mb-0' }) {
    const options = masters?.[category] || [];
    const current = String(value || '');
    const known = options.some((option) => option.value === current);
    const masterName = JOINT_MASTER_CATEGORIES[category] || category;

    return (
        <div className={className}>
            <label className="form-label small fw-semibold">{label}</label>
            <PcmSelect value={current} onChange={onChange} disabled={disabled}>
                <option value="">-- Pilih {masterName} --</option>
                {current && !known && <option value={current}>{current} (data lama, belum di master)</option>}
                {options.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                ))}
            </PcmSelect>
            {masters && options.length === 0 && (
                <small className="pcm-cell-sub">
                    Master {masterName} masih kosong. Minta superadmin menambahkannya di Admin &gt; Master Parameter.
                </small>
            )}
        </div>
    );
}

const FITUP_CHECKS = [
    ['fitup_alignment', 'Alignment'],
    ['fitup_root_gap', 'Root Gap'],
    ['fitup_bevel', 'Bevel'],
    ['fitup_hi_low', 'Hi-Lo'],
    ['fitup_tack_weld', 'Tack Weld'],
];

/**
 * Jenis defect las. Kode dan label sama dengan pilihan Defect Type di form
 * inspeksi QA/QC, karena joint REPAIR mewarisi defect_type dari laporan FAIL.
 */
const DEFECT_OPTIONS = [
    ['POROSITY', 'Porosity'],
    ['UNDERCUT', 'Undercut'],
    ['INCOMPLETE_PENETRATION', 'Incomplete Penetration'],
    ['CRACK', 'Crack'],
    ['SLAG', 'Slag Inclusion'],
    ['LACK_OF_FUSION', 'Lack of Fusion'],
    ['MISALIGNMENT', 'Excessive Misalignment'],
];

const REPAIR_METHOD_OPTIONS = ['Grinding', 'Weld Build-up', 'Cut & Re-weld'];

function QcSelect({ label, name, value, onChange }) {
    return (
        <div>
            <label className="form-label small fw-semibold">{label}</label>
            <PcmSelect value={value} onChange={onChange} ariaLabel={label}>
                <option value="">-- Pilih --</option>
                {QC_VALUE_OPTIONS.map(v => <option key={v} value={v}>{v}</option>)}
            </PcmSelect>
        </div>
    );
}

/**
 * Render dua seksi form: checklist fit-up + parameter pengelasan, lalu repair
 * tracking. State-nya tetap milik pemanggil (editData / setEditData), dan
 * nama input === nama kolom di tabel joints.
 */
export function ConstructionChecklistSection({ editData, setEditData, showWelding = true, masters = null }) {
    const set = (name) => (e) => setEditData({ ...editData, [name]: e.target.value });
    const [fillerOptions, setFillerOptions] = useState([]);

    useEffect(() => {
        let alive = true;
        loadFillerMaterials()
            .then((options) => {
                if (alive) setFillerOptions(options);
            })
            .catch(() => {
                /* Master belum bisa dibaca: dropdown tetap tampil kosong. */
            });
        return () => {
            alive = false;
        };
    }, []);

    const fillerChoices = editData.filler_material && !fillerOptions.includes(editData.filler_material)
        ? [editData.filler_material, ...fillerOptions]
        : fillerOptions;

    return (
        <>
            <div className="pcm-form-section mt-3">
                <span className="pcm-form-section__title">CHECKLIST FIT-UP &amp; INSPEKSI QC</span>
                <div className="row g-3 row-cols-2 row-cols-md-5">
                    {FITUP_CHECKS.map(([name, label], index) => (
                        <div className={index === FITUP_CHECKS.length - 1 ? 'col-12' : 'col'} key={name}>
                            <QcSelect label={label} name={name} value={editData[name]} onChange={set(name)} />
                        </div>
                    ))}
                </div>
                {/* Inspector & tanggal diisi QA/QC lewat lembar QC isometrik; di sini hanya dibaca. */}
                <div className="row g-3 mt-0">
                    <div className="col-12 col-md-6">
                        <div className="form-label small fw-semibold mb-1">Inspector QC</div>
                        <div className="form-control bg-light pcm-code" aria-readonly="true">{editData.fitup_inspector || '-'}</div>
                    </div>
                    <div className="col-12 col-md-6">
                        <div className="form-label small fw-semibold mb-1">Tanggal Inspeksi QC</div>
                        <div className="form-control bg-light pcm-code" aria-readonly="true">{editData.fitup_inspection_date || '-'}</div>
                    </div>
                </div>
                <small className="pcm-cell-sub d-block mt-1">Diisi QA/QC di lembar QC isometrik (pemeriksaan sebelum las).</small>
                {!showWelding && (
                    <div className="mt-3">
                        <label className="form-label small fw-semibold">Remarks Fabrication</label>
                        <textarea
                            className="form-control"
                            rows="2"
                            placeholder="Catatan tambahan (opsional)"
                            value={editData.construction_remarks}
                            onChange={set('construction_remarks')}
                        ></textarea>
                    </div>
                )}
            </div>

            {showWelding && (
                <div className="pcm-form-section mt-3">
                    <span className="pcm-form-section__title">PARAMETER PENGELASAN</span>
                    <div className="row g-3">
                        <div className="col-12 col-md-6">
                            <QcOwnedValue label="Proses Pengelasan" value={editData.welding_process} />
                        </div>
                        <div className="col-12 col-md-6">
                            <label className="form-label small fw-semibold">Filler Material</label>
                            <PcmSelect value={editData.filler_material} onChange={set('filler_material')} ariaLabel="Filler Material">
                                <option value="">-- Pilih Filler --</option>
                                {fillerChoices.map(code => <option key={code} value={code}>{code}</option>)}
                            </PcmSelect>
                        </div>
                        <div className="col-6">
                            <label className="form-label small fw-semibold">Preheat (&deg;C)</label>
                            <input
                                type="text"
                                inputMode="decimal"
                                className="form-control"
                                placeholder="mis. 15"
                                value={editData.preheat}
                                onChange={set('preheat')}
                            />
                        </div>
                        <div className="col-6">
                            <label className="form-label small fw-semibold">Suhu Interpass (&deg;C)</label>
                            <input
                                type="text"
                                inputMode="decimal"
                                className="form-control"
                                placeholder="mis. 120"
                                value={editData.interpass_temperature}
                                onChange={set('interpass_temperature')}
                            />
                        </div>
                    </div>
                <div className="mt-3">
                        <label className="form-label small fw-semibold">Remarks Fabrication</label>
                        <textarea
                            className="form-control"
                            rows="2"
                            placeholder="Catatan tambahan (opsional)"
                            value={editData.construction_remarks}
                            onChange={set('construction_remarks')}
                        ></textarea>
                    </div>
                </div>
            )}

            <div className="pcm-form-section mt-3">
                <span className="pcm-form-section__title">
                    REPAIR TRACKING
                </span>
                <div className="row g-2">
                    <div className="col-6 col-lg-4">
                        <label className="form-label small fw-semibold">Status Repair</label>
                        <PcmSelect
                            value={editData.repair_status || (editData.repair_no ? 'OPEN' : '')}
                            onChange={set('repair_status')}
                            disabled={editData.repair_status === 'CUT_OUT'}
                        >
                            <option value="">-- Pilih Status --</option>
                            <option value="OPEN">OPEN (Masih Berjalan)</option>
                            <option value="CLOSED">CLOSED (Selesai)</option>
                            {editData.repair_status === 'CUT_OUT' && (
                                <option value="CUT_OUT">CUT OUT (Wajib dipotong)</option>
                            )}
                        </PcmSelect>
                    </div>
                    <div className="col-6 col-lg-4">
                        <label className="form-label small fw-semibold">No. Repair</label>
                        <input
                            type="text"
                            className="form-control"
                            placeholder="Otomatis (R-001)"
                            value={editData.repair_no || ''}
                            readOnly
                        />
                        <small className="text-muted">
                            Nomor dibuat otomatis per isometrik
                            {Number(editData.repair_cycle) > 1 ? ` · repair ke-${editData.repair_cycle}` : ''}.
                        </small>
                    </div>
                    <div className="col-6 col-lg-4">
                        <label className="form-label small fw-semibold">Jenis Defect</label>
                        <PcmSelect value={editData.repair_defect || ''} onChange={set('repair_defect')} ariaLabel="Jenis Defect">
                            <option value="">-- Pilih Defect --</option>
                            {editData.repair_defect && !DEFECT_OPTIONS.some(([code]) => code === editData.repair_defect) && (
                                <option value={editData.repair_defect}>{editData.repair_defect} (data lama)</option>
                            )}
                            {DEFECT_OPTIONS.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                        </PcmSelect>
                    </div>
                    <div className="col-6 col-lg-4">
                        <label className="form-label small fw-semibold">Metode Perbaikan</label>
                        <PcmSelect value={editData.repair_method} onChange={set('repair_method')}>
                            <option value="">-- Pilih --</option>
                            {REPAIR_METHOD_OPTIONS.map(v => <option key={v} value={v}>{v}</option>)}
                        </PcmSelect>
                    </div>
                    <div className="col-6 col-lg-4">
                        <MasterSelect
                            category="welder"
                            label="Welder Repair"
                            value={editData.repair_welder}
                            onChange={set('repair_welder')}
                            masters={masters}
                        />
                    </div>
                    <div className="col-6 col-lg-4">
                        <label className="form-label small fw-semibold">Tanggal Repair</label>
                        <input
                            type="date"
                            className="form-control"
                            value={editData.repair_date}
                            onChange={set('repair_date')}
                        />
                    </div>
                    <div className="col-12">
                        <label className="form-label small fw-semibold">Keterangan Repair</label>
                        <textarea
                            className="form-control"
                            rows="2"
                            value={editData.repair_remarks}
                            onChange={set('repair_remarks')}
                        ></textarea>
                    </div>
                </div>
            </div>
        </>
    );
}
