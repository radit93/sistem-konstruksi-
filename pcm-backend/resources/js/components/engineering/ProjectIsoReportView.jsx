import React, { useEffect, useState } from 'react';
import { api } from '../../api';
import { JointStatusChip } from '../construction/jointUi';

/**
 * Preview of a project's isometric report before it is downloaded as Excel.
 * Each ISO can be expanded to show all of its joints (same columns as the Excel sheet).
 * Filtering is done in Excel via the filter buttons on the header row.
 */

const formatDate = (value) => {
    const m = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '-';
};

const dash = (value) => (value === null || value === undefined || value === '' ? '-' : value);

const FITUP_QC_LABEL = { APPROVED: 'Approved', REJECTED: 'Rejected' };

/** Joint detail columns in the preview, in the same order as the Excel sheet. */
const JOINT_COLUMNS = [
    ['Spool', (j) => j.spool_no],
    ['Joint', (j) => j.joint_no],
    ['Connection', (j) => j.connection],
    ['Shop/Field', (j) => j.location],
    ['Type', (j) => j.joint_type],
    ['Dia', (j) => (j.dia_inch ? `${j.dia_inch}"` : '')],
    ['Mat A (Spec · Size · Sch)', (j) => [j.mat_a_spec, j.mat_a_size, j.mat_a_sch].filter(Boolean).join(' · ')],
    ['Mat B (Spec · Size · Sch)', (j) => [j.mat_b_spec, j.mat_b_size, j.mat_b_sch].filter(Boolean).join(' · ')],
    ['WPS', (j) => j.wps],
    ['Method', (j) => j.welding_process],
    ['Fit Up', (j) => formatDate(j.fit_date)],
    ['QC Fit-up', (j) => [FITUP_QC_LABEL[j.fitup_qc_status] || 'Pending', j.fitup_inspector, j.fitup_inspection_date && formatDate(j.fitup_inspection_date)].filter(Boolean).join(' · ')],
    ['Welder', (j) => j.welder],
    ['Weld Date', (j) => formatDate(j.weld_date)],
    ['Visual', (j) => [j.visual_result, j.visual_date && formatDate(j.visual_date), j.visual_report].filter(Boolean).join(' · ')],
    ['NDT', (j) => [j.ndt_required === null ? '' : (j.ndt_required ? 'Required' : 'Not required'), j.ndt_kind, j.ndt_result, j.ndt_date && formatDate(j.ndt_date), j.ndt_report].filter(Boolean).join(' · ')],
    ['Repair', (j) => [j.repair_no, j.repair_defect, j.repair_status].filter(Boolean).join(' · ')],
    ['Test Package', (j) => [j.test_package, j.test_package_status].filter(Boolean).join(' · ')],
];

export function ProjectIsoReportView({ projectId, projectLabel, onBack, onOpenDrawing, onViewFile }) {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [exporting, setExporting] = useState(false);
    const [expanded, setExpanded] = useState(() => new Set());

    useEffect(() => {
        let alive = true;
        setLoading(true);
        setError('');
        api.get(`/projects/${projectId}/iso-report`)
            .then((res) => { if (alive) setData(res); })
            .catch((err) => { if (alive) setError(err.message || 'Failed to load the report.'); })
            .finally(() => { if (alive) setLoading(false); });
        return () => { alive = false; };
    }, [projectId]);

    const drawings = data?.drawings || [];
    const allOpen = drawings.length > 0 && drawings.every((d) => expanded.has(d.id));

    const toggle = (id) => setExpanded((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
    });
    const toggleAll = () => setExpanded(allOpen ? new Set() : new Set(drawings.map((d) => d.id)));

    const exportExcel = async () => {
        setExporting(true);
        setError('');
        try {
            const { blob, filename } = await api.fetchFile(`/projects/${projectId}/iso-report/excel`, `Laporan_ISO_${projectId}.xlsx`);
            api.saveBlob(blob, filename);
        } catch (err) {
            setError(err.message || 'Failed to create the Excel file.');
        } finally {
            setExporting(false);
        }
    };

    const totals = data?.totals || { drawings: 0, joints: 0, fitup_ok: 0, welded: 0, visual_ok: 0, tested: 0 };
    const kpis = [
        ['ISO', totals.drawings], ['Joint', totals.joints], ['Fit-up OK', totals.fitup_ok],
        ['Welded', totals.welded], ['Visual OK', totals.visual_ok], ['Tested', totals.tested],
    ];

    return (
        <div>
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
                <div className="d-flex align-items-center gap-2 min-w-0">
                    <button type="button" className="btn btn-outline-secondary btn-sm fw-bold" onClick={onBack}>&larr; Isometric Register</button>
                    <div className="min-w-0">
                        <div className="fw-bold text-dark">Project ISO Report</div>
                        <div className="pcm-cell-sub text-truncate">{projectLabel}</div>
                    </div>
                </div>
                <button type="button" className="btn btn-primary btn-sm fw-bold px-3" onClick={exportExcel} disabled={exporting || loading || !drawings.length}>
                    {exporting ? 'Preparing Excel...' : 'Download Excel'}
                </button>
            </div>

            <div className="pcm-cell-sub mb-3">
                Each isometric is a parent row; its joints are child rows (expand or collapse with the +/&#8722; buttons on the left). The ISO Images sheet is linked from the Image column; filtering happens in Excel via the header-row filter.
            </div>

            <div className="row g-2 mb-3">
                {kpis.map(([label, value]) => (
                    <div key={label} className="col-4 col-lg-2">
                        <div className="pcm-card p-2 text-center h-100">
                            <div className="pcm-cell-sub">{label}</div>
                            <div className="fw-bold fs-5 text-dark">{loading ? '…' : value}</div>
                        </div>
                    </div>
                ))}
            </div>

            {error && <div className="alert alert-danger py-2 small" role="alert">{error}</div>}

            <div className="pcm-card">
                <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2 border-bottom">
                    <div className="fw-bold text-dark small">Isometrics &amp; Joints</div>
                    {drawings.length > 0 && (
                        <button type="button" className="btn btn-outline-secondary btn-sm fw-bold" onClick={toggleAll}>
                            {allOpen ? 'Collapse All' : 'Expand All'}
                        </button>
                    )}
                </div>
                <div className="table-responsive">
                    <table className="table table-sm align-middle pcm-table mb-0">
                        <thead>
                            <tr>
                                <th className="ps-3" style={{ width: 36 }} aria-label="Expand joints" />
                                <th>Drawing No</th>
                                <th className="text-center">Rev</th>
                                <th>Line No &amp; Service</th>
                                <th>Area</th>
                                <th className="text-center">Joint</th>
                                <th className="text-center">Fit-up OK</th>
                                <th className="text-center">Welded</th>
                                <th className="text-center">Visual OK</th>
                                <th className="text-center">Tested</th>
                                <th className="text-end pe-3">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading && <tr><td colSpan={11} className="text-center text-secondary py-4">Loading report...</td></tr>}
                            {!loading && !drawings.length && <tr><td colSpan={11} className="text-center text-secondary py-4">No isometrics in this project.</td></tr>}
                            {!loading && drawings.map((iso) => {
                                const open = expanded.has(iso.id);
                                return (
                                    <React.Fragment key={iso.id}>
                                        <tr className={open ? 'table-active' : undefined}>
                                            <td className="ps-3">
                                                <button
                                                    type="button"
                                                    onClick={() => toggle(iso.id)}
                                                    aria-expanded={open}
                                                    aria-label={`${open ? 'Collapse' : 'Expand'} joints for ${iso.drawing_no}`}
                                                    style={{ width: 28, height: 28, border: '1px solid #cbd5e1', borderRadius: 6, background: 'transparent', color: '#1e3a8a', fontWeight: 700, lineHeight: 1 }}
                                                >
                                                    {open ? '−' : '+'}
                                                </button>
                                            </td>
                                            <td>
                                                <div className="fw-bold text-dark">{iso.drawing_no}</div>
                                                {iso.sheet && <div className="pcm-cell-sub">{iso.sheet}</div>}
                                            </td>
                                            <td className="text-center">{dash(iso.rev)}</td>
                                            <td>
                                                <div>{dash(iso.line_no)}</div>
                                                {iso.line_service && <div className="pcm-cell-sub">{iso.line_service}</div>}
                                            </td>
                                            <td>{dash(iso.area)}</td>
                                            <td className="text-center fw-bold">{iso.joints_total}</td>
                                            <td className="text-center">{iso.fitup_ok}</td>
                                            <td className="text-center">{iso.welded}</td>
                                            <td className="text-center">{iso.visual_ok}</td>
                                            <td className="text-center">{iso.tested}</td>
                                            <td className="text-end pe-3 text-nowrap">
                                                <button type="button" className="btn btn-outline-primary btn-sm fw-bold me-1" onClick={() => onViewFile(iso)} disabled={!iso.has_file} title={iso.has_file ? 'View isometric image' : 'No drawing file yet'}>
                                                    Image
                                                </button>
                                                <button type="button" className="btn btn-outline-secondary btn-sm fw-bold" onClick={() => onOpenDrawing(iso.id)}>Detail</button>
                                            </td>
                                        </tr>
                                        {open && (
                                            <tr>
                                                {/* max-width 0: the wide joint table scrolls on its own and does not widen the ISO table. */}
                                                <td colSpan={11} className="p-0" style={{ maxWidth: 0 }}>
                                                    <JointTable joints={iso.joints} />
                                                </td>
                                            </tr>
                                        )}
                                    </React.Fragment>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}

function JointTable({ joints }) {
    if (!joints.length) {
        return <div className="px-4 py-3 small text-secondary">No joints in this isometric.</div>;
    }
    return (
        <div className="ps-4" style={{ background: 'rgba(148,163,184,0.08)', width: '100%', overflowX: 'auto' }}>
            <table className="table table-sm align-middle mb-0 small" style={{ width: 'max-content', minWidth: '100%' }}>
                <thead>
                    <tr>
                        {JOINT_COLUMNS.map(([label]) => <th key={label} className="text-nowrap">{label}</th>)}
                        <th className="text-nowrap pe-3">Status</th>
                    </tr>
                </thead>
                <tbody>
                    {joints.map((joint, index) => (
                        <tr key={`${joint.joint_id ?? 'm'}-${joint.spool_no}-${joint.joint_no}-${index}`}>
                            {JOINT_COLUMNS.map(([label, read]) => <td key={label} className="text-nowrap">{dash(read(joint))}</td>)}
                            <td className="pe-3"><JointStatusChip status={joint.joint_status} /></td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

export default ProjectIsoReportView;
