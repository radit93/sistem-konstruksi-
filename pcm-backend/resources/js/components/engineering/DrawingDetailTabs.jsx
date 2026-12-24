import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../api';
import { formatDateId } from '../../dates';
import { JointStatusChip, RepairChip } from '../construction/jointUi';

/**
 * Isi tambahan modal detail isometrik (Engineering). Data diambil sekali dari
 * GET /drawings/{id}/detail; bagian yang tidak boleh dibaca role bernilai null.
 */
export function useDrawingDetail(drawingId) {
    const [state, setState] = useState({ detail: null, loading: false, error: '' });

    useEffect(() => {
        if (!drawingId) {
            setState({ detail: null, loading: false, error: '' });
            return undefined;
        }
        let active = true;
        setState({ detail: null, loading: true, error: '' });
        api.get(`/drawings/${drawingId}/detail`)
            .then((detail) => active && setState({ detail, loading: false, error: '' }))
            .catch((err) => active && setState({ detail: null, loading: false, error: err.message || 'Gagal memuat detail drawing.' }));
        return () => { active = false; };
    }, [drawingId]);

    if (state.detail && String(state.detail.drawing?.id) !== String(drawingId)) return {detail:null,loading:Boolean(drawingId),error:''};
    return state;
}

const TABS = [
    ['summary', 'Ringkasan'],
    ['joints', 'Spool & Joint'],
    ['material', 'Material (BOM)'],
    ['documents', 'Revisi & Dokumen'],
];

function tabCount(key, detail) {
    if (!detail) return null;
    if (key === 'joints') {
        if (detail.welding_map === null && detail.joints === null) return null;
        return detail.iso_actual?.joints ?? detail.welding_map?.length ?? detail.joints?.length ?? null;
    }
    if (key === 'material') return detail.bom?.length ?? null;
    if (key === 'documents') return detail.documents?.length ?? null;
    return null;
}

export function DrawingDetailTabbar({ active, onChange, detail }) {
    return (
        <div className="pcm-tabbar p-0 mb-3" role="tablist" aria-label="Bagian detail drawing">
            {TABS.map(([key, label]) => {
                const count = tabCount(key, detail);
                return (
                    <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={active === key}
                        className={`pcm-tabbar__item${active === key ? ' is-active' : ''}`}
                        style={{ height: 34, padding: '0 12px', fontSize: 13 }}
                        onClick={() => onChange(key)}
                    >
                        {label}
                        {count !== null && <span className="ms-2" style={{ opacity: 0.75, fontWeight: 600 }}>{count}</span>}
                    </button>
                );
            })}
        </div>
    );
}

function Spec({ label, value, mono = false, col = 'col-6 col-md-3' }) {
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

function Notice({ children }) {
    return <div className="pcm-spec pcm-cell-sub text-center py-3">{children}</div>;
}

function LoadState({ loading, error }) {
    if (loading) return <Notice>Memuat data terkait drawing...</Notice>;
    if (error) return <div className="alert alert-danger py-2 small mb-0">{error}</div>;
    return null;
}

const pair = (a, b, unit = '') => {
    const parts = [a, b].filter((v) => v !== null && v !== undefined && v !== '');
    return parts.length ? `${parts.join(' / ')}${unit}` : '-';
};

function ProgressTile({ label, done, total }) {
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    return (
        <div className="col-6 col-md">
            <div className="pcm-spec">
                <span className="pcm-spec__label">{label}</span>
                <span className="pcm-spec__value">{total > 0 ? `${done} / ${total}` : '-'}</span>
                <div
                    className="mt-1 rounded"
                    style={{ height: 4, background: 'var(--pcm-line-soft)' }}
                    role="progressbar"
                    aria-label={label}
                    aria-valuenow={pct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                >
                    <div className="rounded" style={{ height: 4, width: `${pct}%`, background: pct === 100 ? 'var(--pcm-success)' : 'var(--pcm-primary)' }} />
                </div>
            </div>
        </div>
    );
}

/** Bagian modal detail isometrik: data proses line dan progres lapangan. */
export function DrawingSummaryExtra({ drawing, detail, loading, error }) {
    const line = detail?.line_service;
    const progress = detail?.progress;
    const welded = detail?.joints ? detail.joints.filter((j) => String(j.joint_type).toUpperCase() !== 'BOLTED').length : 0;

    return (
        <>
            <SectionTitle>Data Proses (Line Service)</SectionTitle>
            {loading || error ? <LoadState loading={loading} error={error} /> : !drawing.line_no ? (
                <Notice>Drawing ini belum punya Line Number.</Notice>
            ) : !line ? (
                <Notice>Line {drawing.line_no} belum terdaftar di menu Line Service.</Notice>
            ) : (
                <div className="row g-3">
                    <Spec label="Fluida / Kode" value={pair(line.service_name, line.fluid_code)} />
                    <Spec label="Piping Class" value={line.piping_class} mono />
                    <Spec label="Design Press / Temp" value={pair(line.design_press, line.design_temp)} />
                    <Spec label="Operating Press / Temp" value={pair(line.operating_press, line.operating_temp)} />
                    <Spec label="Test Pressure" value={line.test_press} />
                    <Spec label="Test Medium" value={line.test_medium} />
                    <Spec label="Insulasi" value={line.insulation} col="col-12 col-md-6" />
                </div>
            )}

            <SectionTitle>Progres Lapangan</SectionTitle>
            {loading || error ? <LoadState loading={loading} error={error} /> : !progress ? (
                <Notice>Role Anda tidak punya akses membaca progres joint.</Notice>
            ) : progress.total === 0 ? (
                <Notice>Belum ada joint lapangan untuk drawing ini.</Notice>
            ) : (
                <div className="row g-2">
                    <ProgressTile label="Fit-Up" done={progress.fitup} total={progress.total} />
                    <ProgressTile label="Las" done={progress.welded} total={welded} />
                    <ProgressTile label="Visual" done={progress.visual} total={progress.total} />
                    <ProgressTile label="NDT (wajib)" done={progress.ndt} total={progress.ndt_required} />
                    <ProgressTile label="Uji Tekan" done={progress.tested} total={progress.total} />
                    <div className="col-6 col-md">
                        <div className="pcm-spec">
                            <span className="pcm-spec__label">Repair Terbuka</span>
                            <span className="pcm-spec__value" style={{ color: progress.repair_open ? 'var(--pcm-warning)' : undefined }}>
                                {progress.repair_open}
                            </span>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}

const jointIdentity = (jointNo) => {
    const match = String(jointNo || '').match(/(\d+)\s*([A-Za-z]{1,8})?/);
    return match ? { seq: Number(match[1]), suffix: String(match[2] || '').toUpperCase() } : { seq: 0, suffix: '' };
};

/** Gabungan welding map (rencana) dan joint lapangan, kuncinya spool + nomor joint + sufiks. */
function mergeJointRows(weldingMap, joints) {
    const rows = new Map();
    (weldingMap || []).forEach((map) => {
        const id = jointIdentity(map.joint_no);
        rows.set(`${map.spool_no || ''}|${id.seq}:${id.suffix}`, { key: `m${map.id}`, spool: map.spool_no, map, joint: null });
    });
    (joints || []).forEach((joint) => {
        const suffix = String(joint.joint_suffix || '').toUpperCase();
        const key = `${joint.spool_no || ''}|${joint.seq}:${suffix}`;
        if (rows.has(key)) rows.get(key).joint = joint;
        else rows.set(key, { key: `j${joint.id}`, spool: joint.spool_no, map: null, joint });
    });
    const list = Array.from(rows.values());
    list.sort((a, b) => {
        const idA = a.map ? jointIdentity(a.map.joint_no) : { seq: a.joint?.seq ?? 0, suffix: String(a.joint?.joint_suffix || '').toUpperCase() };
        const idB = b.map ? jointIdentity(b.map.joint_no) : { seq: b.joint?.seq ?? 0, suffix: String(b.joint?.joint_suffix || '').toUpperCase() };
        return String(a.spool || '').localeCompare(String(b.spool || ''), undefined, { numeric: true })
            || (idA.seq - idB.seq)
            || idA.suffix.localeCompare(idB.suffix);
    });
    return list;
}

export function DrawingJointsTab({ detail, loading, error }) {
    const rows = useMemo(() => mergeJointRows(detail?.welding_map, detail?.joints), [detail]);
    if (loading || error) return <LoadState loading={loading} error={error} />;
    if (detail.welding_map === null && detail.joints === null) return <Notice>Role Anda tidak punya akses membaca welding map maupun joint.</Notice>;
    if (rows.length === 0) return <Notice>Belum ada welding map atau joint untuk drawing ini.</Notice>;

    const showField = detail.joints !== null;
    const spools = [...new Set(rows.map((r) => r.spool || '-'))];

    return (
        <>
            <div className="pcm-cell-sub mb-2">
                {spools.length} spool · {rows.length} joint
                {!showField && ' · status lapangan tidak ditampilkan (butuh akses joint)'}
            </div>
            <div className="table-responsive border rounded">
                <table className="table table-sm align-middle pcm-table mb-0">
                    <thead>
                        <tr>
                            <th>Spool</th>
                            <th>Joint</th>
                            <th>Tipe</th>
                            <th className="text-center">Size</th>
                            <th className="text-center">Dia-Inch</th>
                            <th className="text-center">Tebal</th>
                            <th>Material A / B</th>
                            <th>WPS</th>
                            {showField && <th>Welder</th>}
                            {showField && <th>Fit-Up / Las</th>}
                            {showField && <th>Status</th>}
                            {showField && <th>Repair</th>}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map(({ key, spool, map, joint }) => (
                            <tr key={key}>
                                <td className="pcm-code">{spool || '-'}</td>
                                <td className="pcm-code fw-bold text-dark">
                                    {map?.joint_no || (joint ? `J-${String(joint.seq).padStart(2, '0')}${joint.joint_suffix || ''}` : '-')}
                                    {!map && <div className="pcm-cell-sub">tanpa welding map</div>}
                                </td>
                                <td>{map?.joint_type || joint?.joint_type || '-'}{joint?.shop_field ? <div className="pcm-cell-sub">{joint.shop_field}</div> : null}</td>
                                <td className="text-center pcm-code">{map?.size || joint?.size_in || '-'}</td>
                                <td className="text-center pcm-code">{map?.dia_inch ?? '-'}</td>
                                <td className="text-center pcm-code">{map?.thickness ?? '-'}</td>
                                <td>
                                    {map ? (
                                        <>
                                            <div>{[map.mat_a_item, map.mat_a_spec, map.mat_a_class].filter(Boolean).join(' · ') || '-'}</div>
                                            <div className="pcm-cell-sub">{[map.mat_b_item, map.mat_b_spec, map.mat_b_class].filter(Boolean).join(' · ') || '-'}</div>
                                        </>
                                    ) : '-'}
                                </td>
                                <td className="pcm-code">{map?.wps_no || joint?.wps || '-'}</td>
                                {showField && <td>{joint?.welder || '-'}</td>}
                                {showField && (
                                    <td className="pcm-cell-sub" style={{ whiteSpace: 'nowrap' }}>
                                        {joint?.fit_date ? formatDateId(joint.fit_date) : '-'}
                                        <br />
                                        {joint?.weld_date ? formatDateId(joint.weld_date) : '-'}
                                    </td>
                                )}
                                {showField && (
                                    <td>
                                        {joint ? <JointStatusChip status={joint.status} /> : <span className="pcm-cell-sub">Belum dibuat</span>}
                                        {joint?.ndt_required && <div className="pcm-cell-sub mt-1">Wajib NDT</div>}
                                    </td>
                                )}
                                {showField && <td>{joint ? <RepairChip joint={joint} /> : '-'}</td>}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </>
    );
}

export function DrawingMaterialTab({ detail, loading, error }) {
    if (loading || error) return <LoadState loading={loading} error={error} />;
    if (detail.bom === null) return <Notice>Role Anda tidak punya akses membaca BOM.</Notice>;
    if (detail.bom.length === 0) return <Notice>Belum ada BOM untuk drawing ini. Tambahkan di menu Bill of Materials.</Notice>;

    return (
        <div className="table-responsive border rounded">
            <table className="table table-sm align-middle pcm-table mb-0">
                <thead>
                    <tr>
                        <th>Spool</th>
                        <th className="text-center">Item</th>
                        <th>Desc Item</th>
                        <th className="text-center">Size</th>
                        <th className="text-center">Sch</th>
                        <th className="text-center">Class</th>
                        <th>Specs</th>
                        <th className="text-start">Qty</th>
                        <th>Tag</th>
                    </tr>
                </thead>
                <tbody>
                    {detail.bom.map((row) => (
                        <tr key={row.id}>
                            <td className="pcm-code">{row.spool_no || '-'}</td>
                            <td className="text-center pcm-code">{row.item_no ?? '-'}</td>
                            <td className="pcm-cell-strong">
                                {row.description || row.component_type || '-'}
                                {row.component_type && row.description && row.description !== row.component_type && (
                                    <div className="pcm-cell-sub">{row.component_type}</div>
                                )}
                                {row.needs_review && (
                                    <span className="pcm-chip fw-semibold border mt-1" style={{ backgroundColor: '#fef3c7', borderColor: '#fcd34d', color: '#92400e', fontSize: '0.6875rem', padding: '0.1rem 0.4rem' }}>
                                        Perlu tinjau
                                    </span>
                                )}
                            </td>
                            <td className="text-center pcm-code">{row.size || '-'}</td>
                            <td className="text-center pcm-code">{row.rating_sch || '-'}</td>
                            <td className="text-center pcm-code">{row.class || '-'}</td>
                            <td>{row.material_spec || '-'}</td>
                            <td className="text-start pcm-code text-nowrap">{Number(parseFloat(row.qty || 0).toFixed(2))} {row.unit || ''}</td>
                            <td className="pcm-code">{row.tag_number || '-'}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

export function DrawingDocumentsTab({ detail, loading, error }) {
    if (loading || error) return <LoadState loading={loading} error={error} />;

    return (
        <>
            <div className="pcm-form-section__title mb-2">Riwayat Revisi &amp; Transmittal</div>
            {detail.documents === null ? (
                <Notice>Role Anda tidak punya akses membaca Document Control.</Notice>
            ) : detail.documents.length === 0 ? (
                <Notice>Belum ada catatan di Document Control untuk drawing ini.</Notice>
            ) : (
                <div className="table-responsive border rounded">
                    <table className="table table-sm align-middle pcm-table mb-0">
                        <thead>
                            <tr>
                                <th>No. Dokumen</th>
                                <th className="text-center">Rev</th>
                                <th>Status</th>
                                <th>Masuk / Terbit</th>
                                <th>Transmittal</th>
                                <th>Didistribusikan ke</th>
                                <th>Catatan</th>
                            </tr>
                        </thead>
                        <tbody>
                            {detail.documents.map((doc) => (
                                <tr key={doc.id}>
                                    <td className="pcm-code fw-bold text-dark">{doc.document_no || '-'}<div className="pcm-cell-sub">{doc.title}</div></td>
                                    <td className="text-center pcm-code">{doc.rev_no || '-'}</td>
                                    <td>{doc.status_doc || '-'}</td>
                                    <td className="pcm-cell-sub" style={{ whiteSpace: 'nowrap' }}>
                                        {doc.incoming_date ? formatDateId(doc.incoming_date) : '-'}
                                        <br />
                                        {doc.issued_date ? formatDateId(doc.issued_date) : '-'}
                                    </td>
                                    <td className="pcm-code">{doc.transmittal_no || '-'}</td>
                                    <td>{doc.distributed_to || '-'}{doc.receiver_name ? <div className="pcm-cell-sub">{doc.receiver_name}</div> : null}</td>
                                    <td className="pcm-cell-sub">{doc.remarks || '-'}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            <div className="pcm-form-section__title mb-2 mt-3">Test Package Terkait</div>
            {detail.test_packages === null ? (
                <Notice>Role Anda tidak punya akses membaca Test Package.</Notice>
            ) : detail.test_packages.length === 0 ? (
                <Notice>Joint drawing ini belum masuk test package mana pun.</Notice>
            ) : (
                <div className="table-responsive border rounded">
                    <table className="table table-sm align-middle pcm-table mb-0">
                        <thead>
                            <tr>
                                <th>No. Paket</th>
                                <th>Sistem</th>
                                <th>Jenis Uji</th>
                                <th className="text-end">Tekanan (bar)</th>
                                <th>Jadwal</th>
                                <th className="text-center">Joint drawing ini</th>
                                <th>Status</th>
                            </tr>
                        </thead>
                        <tbody>
                            {detail.test_packages.map((pkg) => (
                                <tr key={pkg.id}>
                                    <td className="pcm-code fw-bold text-dark">{pkg.pkg_no || '-'}</td>
                                    <td>{pkg.system_name || '-'}</td>
                                    <td>{pkg.test_kind || '-'}</td>
                                    <td className="text-end pcm-code">{pkg.test_pressure_bar ?? '-'}</td>
                                    <td>{pkg.schedule_date ? formatDateId(pkg.schedule_date) : '-'}</td>
                                    <td className="text-center pcm-code">{pkg.drawing_joints_count}</td>
                                    <td><span className="pcm-chip pcm-chip--neutral">{pkg.status || '-'}</span></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </>
    );
}
