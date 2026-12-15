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
        const rows = Math.max(detail.welding_map?.length || 0, detail.joints?.length || 0);
        return detail.welding_map === null && detail.joints === null ? null : rows;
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

/**
 * Angka nyata dari joint (welding map + joint lapangan) bila sudah dimuat; estimasi dari
 * form (bagian 3) hanya ditampilkan bila berbeda.
 */
export function actualOrEstimate(actual, estimate) {
    if (actual === undefined || actual === null) return estimate;
    const same = estimate === null || estimate === undefined || estimate === '' || Number(estimate) === Number(actual);
    return same ? String(Number(actual)) : `${Number(actual)} (estimasi ${Number(estimate)})`;
}

/** Tambahan tab Ringkasan: identitas lengkap, data proses line, progres lapangan. */
export function DrawingSummaryExtra({ drawing, detail, loading, error }) {
    const line = detail?.line_service;
    const progress = detail?.progress;
    const actual = detail?.actual;
    const welded = detail?.joints ? detail.joints.filter((j) => String(j.joint_type).toUpperCase() !== 'BOLTED').length : 0;

    return (
        <>
            <div className="row g-3 mt-0">
                <Spec label="Judul Drawing" value={drawing.title} col="col-12 col-md-6" />
                <Spec label="Line Service" value={drawing.line_service} col="col-12 col-md-6" />
                <Spec label="Total Dia-Inch" value={actualOrEstimate(actual?.dia_inch, drawing.total_dia_inch)} />
                <Spec label="Total Spool" value={actualOrEstimate(actual?.spools, drawing.total_spools)} />
                <Spec label="Tanggal Distribusi" value={drawing.distribution_date ? formatDateId(drawing.distribution_date) : null} />
                <Spec label="Status Drawing" value={drawing.status} />
            </div>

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

const jointSeq = (jointNo) => {
    const match = String(jointNo || '').match(/(\d+)/);
    return match ? Number(match[1]) : null;
};

/** Gabungan welding map (rencana) dan joint lapangan, kuncinya spool + nomor joint. */
function mergeJointRows(weldingMap, joints) {
    const rows = new Map();
    (weldingMap || []).forEach((map) => {
        rows.set(`${map.spool_no || ''}|${jointSeq(map.joint_no)}`, { key: `m${map.id}`, spool: map.spool_no, map, joint: null });
    });
    (joints || []).forEach((joint) => {
        const key = `${joint.spool_no || ''}|${joint.seq}`;
        if (rows.has(key)) rows.get(key).joint = joint;
        else rows.set(key, { key: `j${joint.id}`, spool: joint.spool_no, map: null, joint });
    });
    const list = Array.from(rows.values());
    list.sort((a, b) => String(a.spool || '').localeCompare(String(b.spool || ''), undefined, { numeric: true })
        || (jointSeq(a.map?.joint_no) ?? a.joint?.seq ?? 0) - (jointSeq(b.map?.joint_no) ?? b.joint?.seq ?? 0));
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
                                    {map?.joint_no || (joint ? `J-${String(joint.seq).padStart(2, '0')}` : '-')}
                                    {!map && <div className="pcm-cell-sub">tanpa welding map</div>}
                                </td>
                                <td>{map?.joint_type || joint?.joint_type || '-'}{joint?.shop_field ? <div className="pcm-cell-sub">{joint.shop_field}</div> : null}</td>
                                <td className="text-center pcm-code">{map?.size || joint?.size_in || '-'}</td>
                                <td className="text-center pcm-code">{map?.dia_inch ?? '-'}</td>
                                <td className="text-center pcm-code">{map?.thickness ?? '-'}</td>
                                <td>
                                    {map ? (
                                        <>
                                            <div>{[map.mat_a_item, map.mat_a_spec].filter(Boolean).join(' · ') || '-'}</div>
                                            <div className="pcm-cell-sub">{[map.mat_b_item, map.mat_b_spec].filter(Boolean).join(' · ') || '-'}</div>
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
                        <th>Komponen</th>
                        <th>Deskripsi</th>
                        <th className="text-center">Size</th>
                        <th className="text-center">Rating / Sch</th>
                        <th>Material</th>
                        <th className="text-end">Qty</th>
                        <th>Tag</th>
                    </tr>
                </thead>
                <tbody>
                    {detail.bom.map((row) => (
                        <tr key={row.id}>
                            <td className="pcm-code">{row.spool_no || '-'}</td>
                            <td className="text-center pcm-code">{row.item_no ?? '-'}</td>
                            <td>{row.component_type || '-'}</td>
                            <td className="pcm-cell-strong">{row.description || '-'}</td>
                            <td className="text-center pcm-code">{row.size || '-'}</td>
                            <td className="text-center pcm-code">{row.rating_sch || '-'}</td>
                            <td>{row.material_spec || '-'}</td>
                            <td className="text-end pcm-code">{row.qty ?? '-'} {row.unit || ''}</td>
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
