import React, { useState } from 'react';
import { formatDateId } from '../../dates';
import { formatJointSpec } from '../ConstructionChecklist';
import { RepairChip, RepairReasonPanel, useEscapeToClose } from './jointUi';
import { erectionTypeLabel, fabStageChip, fabStageOf, isBoltedJoint, jointLabel } from './fabricationModel';

const FITUP_CHECKS = [
    ['fitup_alignment', 'Alignment'],
    ['fitup_root_gap', 'Root Gap'],
    ['fitup_bevel', 'Bevel'],
    ['fitup_hi_low', 'Hi-Lo'],
    ['fitup_tack_weld', 'Tack Weld'],
];

const KIND_LABELS = { VISUAL: 'Visual (VT)', RT: 'RT', UT: 'UT', PT: 'PT', MT: 'MT', PMI: 'PMI' };

/** Kartu label + nilai, sama dengan detail isometrik Engineering (pcm-spec). */
function Spec({ label, value, mono = false, col = 'col-6 col-md-4' }) {
    return (
        <div className={col}>
            <div className="pcm-spec">
                <span className="pcm-spec__label">{label}</span>
                <span className={`pcm-spec__value${mono ? ' pcm-code' : ''}`}>{value || value === 0 ? value : '-'}</span>
            </div>
        </div>
    );
}

function SectionTitle({ children }) {
    return <div className="pcm-form-section__title mb-2 mt-3">{children}</div>;
}

const withUnit = (value, unit) => (value === null || value === undefined || value === '' ? '' : `${value} ${unit}`);
const dateOrEmpty = (value) => (value ? formatDateId(value) : '');

/**
 * Detail satu joint Fabrication (hanya baca), berpola sama dengan detail
 * isometrik Engineering: judul, tab, kartu spesifikasi, tombol aksi di bawah.
 * Tombol "Isi Pengelasan" membuka form kerja (JointWorkModal).
 */
export function JointDetailModal({ joint, isoText, sheetText, modeTitle, canWork, onWork, onClose }) {
    const [tab, setTab] = useState('summary');
    useEscapeToClose(onClose);

    const bolted = isBoltedJoint(joint);
    const [tone, stageText] = fabStageChip(joint);
    const locked = fabStageOf(joint) === 'qc';
    const inspections = (Array.isArray(joint.inspections) ? joint.inspections : [])
        .slice()
        .sort((a, b) => String(a.insp_date || '').localeCompare(String(b.insp_date || '')) || (a.id || 0) - (b.id || 0));
    const checks = FITUP_CHECKS.filter(([field]) => joint[field]);
    const showRepair = Boolean(joint.repair_no);

    const tabs = [
        ['summary', 'Ringkasan', null],
        ['welding', bolted ? 'Pemasangan' : 'Pengelasan', null],
        ['tests', 'Hasil Test', inspections.length],
        ...(showRepair ? [['repair', 'Repair', null]] : []),
    ];

    return (
        <div
            className="modal show d-block pcm-modal"
            tabIndex="-1"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pcm-joint-detail-title"
            onMouseDown={(event) => {
                if (event.target === event.currentTarget) onClose();
            }}
        >
            <div className="modal-dialog modal-dialog-centered modal-xl modal-dialog-scrollable" style={{ maxWidth: '1140px', width: '92vw' }}>
                <div className="modal-content border-0">
                    <div className="modal-header">
                        <h2 className="modal-title" id="pcm-joint-detail-title">
                            Joint Specifications: <span className="pcm-code">{jointLabel(joint)}</span>
                        </h2>
                        <button type="button" className="btn-close" aria-label="Tutup" onClick={onClose} />
                    </div>

                    <div className="modal-body">
                        <div className="pcm-tabbar p-0 mb-3" role="tablist" aria-label="Bagian detail joint">
                            {tabs.map(([key, label, count]) => (
                                <button
                                    key={key}
                                    type="button"
                                    role="tab"
                                    aria-selected={tab === key}
                                    className={`pcm-tabbar__item${tab === key ? ' is-active' : ''}`}
                                    style={{ height: 34, padding: '0 12px', fontSize: 13 }}
                                    onClick={() => setTab(key)}
                                >
                                    {label}
                                    {count !== null && <span className="ms-2" style={{ opacity: 0.75, fontWeight: 600 }}>{count}</span>}
                                </button>
                            ))}
                        </div>

                        {tab === 'summary' && (
                            <>
                                {locked && (
                                    <div className="pcm-spec pcm-cell-sub mb-3">
                                        Joint ini menunggu Initial Check QA/QC. Data pengelasan baru bisa diisi setelah disetujui.
                                    </div>
                                )}
                                <div className="row g-3">
                                    <Spec label="Isometric Drawing" value={isoText || joint.drawing_no} mono />
                                    <Spec label="Line Number & Sheet" value={[joint.line_no, sheetText].filter(Boolean).join(' · ')} mono />
                                    <Spec label="Menu" value={modeTitle} />

                                    <Spec label="Komponen" value={`${joint.item_a || '-'} \u2192 ${joint.item_b || '-'}`} />
                                    <Spec label="Spec & Size" value={formatJointSpec(joint)} />
                                    <Spec label="Type / Jenis Pekerjaan" value={[bolted ? 'Bolted' : joint.joint_type, joint.erection_type && joint.erection_type !== 'SHOP_WELD' ? erectionTypeLabel(joint.erection_type) : (joint.shop_field || null)].filter(Boolean).join(' · ')} />

                                    <div className="col-6 col-md-4">
                                        <div className="pcm-spec">
                                            <span className="pcm-spec__label">Tahap Fabrication</span>
                                            <span className="pcm-spec__value"><span className={`pcm-chip pcm-chip--${tone}`}>{stageText}</span></span>
                                        </div>
                                    </div>
                                    <Spec label="Status Joint" value={String(joint.status || 'PLANNED').toUpperCase()} mono />
                                    <Spec label="NDT" value={joint.ndt_selected ? 'Wajib (terpilih sampling)' : 'Tidak terpilih'} />
                                </div>

                                <SectionTitle>Data Initial Check QA/QC</SectionTitle>
                                <div className="row g-3">
                                    {!bolted && <Spec label="Welder Stamp" value={joint.welder} mono col="col-6 col-md-3" />}
                                    {!bolted && <Spec label="Welding Method" value={joint.welding_process || joint.method} mono col="col-6 col-md-3" />}
                                    {!bolted && <Spec label="WPS" value={joint.wps} mono col="col-6 col-md-3" />}
                                    <Spec label="Inspector QC" value={joint.fitup_inspector} mono col="col-6 col-md-3" />
                                    <Spec label="Tanggal Fit-up" value={dateOrEmpty(joint.fit_date)} col="col-6 col-md-3" />
                                    <Spec label="Hasil Fit-up" value={joint.fitup_qc_status === 'REJECTED' ? 'Ditolak' : (locked ? 'Menunggu' : 'Disetujui')} col="col-6 col-md-3" />
                                    {checks.length > 0 && (
                                        <Spec label="Checklist Fit-up" value={checks.map(([field, label]) => `${label} ${joint[field]}`).join(' · ')} col="col-12 col-md-6" />
                                    )}
                                </div>
                            </>
                        )}

                        {tab === 'welding' && (
                            <div className="row g-3">
                                {!bolted && <Spec label="Tanggal Pengelasan" value={dateOrEmpty(joint.weld_date)} col="col-6 col-md-3" />}
                                {!bolted && <Spec label="Filler Material" value={joint.filler_material} mono col="col-6 col-md-3" />}
                                {!bolted && <Spec label="Preheat" value={withUnit(joint.preheat, '\u00b0C')} col="col-6 col-md-3" />}
                                {!bolted && <Spec label="Suhu Interpass" value={withUnit(joint.interpass_temperature, '\u00b0C')} col="col-6 col-md-3" />}
                                <Spec label="Remarks Fabrication" value={joint.construction_remarks} col="col-12" />
                            </div>
                        )}

                        {tab === 'tests' && (
                            inspections.length === 0 ? (
                                <div className="pcm-spec pcm-cell-sub text-center py-3">Belum ada hasil Visual atau NDT dari QA/QC.</div>
                            ) : (
                                <div className="table-responsive border rounded">
                                    <table className="table table-sm align-middle pcm-table mb-0">
                                        <thead>
                                            <tr>
                                                <th>Jenis</th>
                                                <th className="text-center">Hasil</th>
                                                <th>Tanggal</th>
                                                <th>Report No</th>
                                                <th>Defect</th>
                                                <th>Inspector</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {inspections.map((row) => {
                                                const fail = String(row.result || '').toUpperCase() === 'FAIL';
                                                return (
                                                    <tr key={row.id}>
                                                        <td className="fw-semibold">{KIND_LABELS[row.kind] || row.kind}</td>
                                                        <td className="text-center"><span className={`pcm-chip pcm-chip--${fail ? 'danger' : 'success'}`}>{fail ? 'Reject' : 'OK'}</span></td>
                                                        <td className="text-nowrap">{dateOrEmpty(row.insp_date) || '-'}</td>
                                                        <td className="pcm-code">{row.report_no || '-'}</td>
                                                        <td>{row.defect_type && row.defect_type !== 'NONE' ? row.defect_type.replace(/_/g, ' ').toLowerCase() : '-'}</td>
                                                        <td className="pcm-code">{row.inspector || '-'}</td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            )
                        )}

                        {tab === 'repair' && (
                            <>
                                <RepairReasonPanel joint={joint} formatDate={formatDateId} />
                                <div className="row g-3">
                                    <div className="col-6 col-md-4">
                                        <div className="pcm-spec">
                                            <span className="pcm-spec__label">No. Repair</span>
                                            <span className="pcm-spec__value"><RepairChip joint={joint} /></span>
                                        </div>
                                    </div>
                                    <Spec label="Metode Perbaikan" value={joint.repair_method} />
                                    <Spec label="Welder Repair" value={joint.repair_welder} mono />
                                    <Spec label="Tanggal Repair" value={dateOrEmpty(joint.repair_date)} />
                                    <Spec label="Keterangan Repair" value={joint.repair_remarks} col="col-12 col-md-8" />
                                </div>
                            </>
                        )}
                    </div>

                    <div className="modal-footer d-flex justify-content-end gap-2">
                        {canWork ? (
                            <button
                                type="button"
                                className="btn btn-primary btn-sm fw-bold px-3 py-1.5"
                                style={{ backgroundColor: '#1e40af', borderColor: '#1d4ed8' }}
                                onClick={onWork}
                            >
                                {fabStageOf(joint) === 'repair' ? 'Isi Repair' : (bolted ? 'Isi Pemasangan' : 'Isi Pengelasan')}
                            </button>
                        ) : (
                            <button type="button" className="btn btn-outline-secondary btn-sm fw-bold px-3 py-1.5" onClick={onClose}>Tutup</button>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
