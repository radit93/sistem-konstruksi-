import React, { useMemo } from 'react';

/*
 * Rekap kinerja welder (Fase 1 analisis QC-2). Dihitung dari joint project
 * terpilih dan laporan inspeksinya; tidak ada endpoint baru.
 * Reject rate NDT = joint yang pernah FAIL RT/UT/PT dibagi joint yang
 * diperiksa RT/UT/PT.
 */

const NDT_KINDS = ['RT', 'UT', 'PT', 'MT'];
const WELDED = ['WELDED', 'VISUAL_OK', 'NDT_OK', 'REPAIR', 'TESTED'];

const pct = (part, whole) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : '-');

/**
 * @param {{ joints: Array<object>, inspections: Array<object> }} props
 */
export function QcWelderSummary({ joints = [], inspections = [] }) {
    const rows = useMemo(() => {
        const byJoint = new Map();
        inspections.forEach((r) => {
            const list = byJoint.get(r.joint_id) || [];
            list.push(r);
            byJoint.set(r.joint_id, list);
        });

        const groups = new Map();
        joints
            .filter((j) => (j.joint_type || '').toUpperCase() !== 'BOLTED')
            .filter((j) => WELDED.includes((j.status || '').toUpperCase()))
            .forEach((j) => {
                const name = (j.welder || '').trim() || '(tanpa welder)';
                const row = groups.get(name) || {
                    welder: name, welded: 0, vtFail: 0, ndtExamined: 0, ndtFail: 0, repair: 0, cutOut: 0,
                };
                const reports = byJoint.get(j.id) || [];
                const ndt = reports.filter((r) => NDT_KINDS.includes((r.kind || '').toUpperCase()));

                row.welded += 1;
                if (reports.some((r) => (r.kind || '').toUpperCase() === 'VISUAL' && r.result === 'FAIL')) row.vtFail += 1;
                if (ndt.length > 0) row.ndtExamined += 1;
                if (ndt.some((r) => r.result === 'FAIL')) row.ndtFail += 1;
                if ((j.status || '').toUpperCase() === 'REPAIR') row.repair += 1;
                if ((j.repair_status || '').toUpperCase() === 'CUT_OUT') row.cutOut += 1;
                groups.set(name, row);
            });

        return [...groups.values()].sort((a, b) => {
            const rate = (r) => (r.ndtExamined ? r.ndtFail / r.ndtExamined : 0);
            return rate(b) - rate(a) || a.welder.localeCompare(b.welder);
        });
    }, [joints, inspections]);

    return (
        <div className="pcm-card">
            <div className="table-responsive">
                <table className="table table-hover align-middle pcm-table mb-0">
                    <thead>
                        <tr>
                            <th scope="col" style={{ minWidth: '150px' }}><span className="pcm-th-title">Welder</span></th>
                            <th scope="col" className="text-center"><span className="pcm-th-title">Joint Dilas</span></th>
                            <th scope="col" className="text-center"><span className="pcm-th-title">VT Fail</span></th>
                            <th scope="col" className="text-center"><span className="pcm-th-title">Diperiksa NDT</span></th>
                            <th scope="col" className="text-center"><span className="pcm-th-title">NDT Fail</span></th>
                            <th scope="col" className="text-center"><span className="pcm-th-title">Reject Rate NDT</span></th>
                            <th scope="col" className="text-center"><span className="pcm-th-title">Repair Aktif</span></th>
                            <th scope="col" className="text-center"><span className="pcm-th-title">Cut-out</span></th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.length === 0 ? (
                            <tr>
                                <td colSpan="8" className="text-center py-5 text-muted">
                                    <p className="mb-1 fw-bold text-dark">Belum ada joint yang dilas</p>
                                    <small>Rekap welder muncul setelah Fabrication mencatat las pada project ini.</small>
                                </td>
                            </tr>
                        ) : rows.map((r) => (
                            <tr key={r.welder}>
                                <td className="pcm-code fw-bold" style={{ color: 'var(--pcm-ink)' }}>{r.welder}</td>
                                <td className="text-center pcm-code">{r.welded}</td>
                                <td className="text-center pcm-code">{r.vtFail}</td>
                                <td className="text-center pcm-code">{r.ndtExamined}</td>
                                <td className="text-center pcm-code">{r.ndtFail}</td>
                                <td className="text-center">
                                    <span className={`pcm-chip pcm-code ${r.ndtFail > 0 ? 'pcm-chip--danger' : 'pcm-chip--neutral'}`}>
                                        {pct(r.ndtFail, r.ndtExamined)}
                                    </span>
                                </td>
                                <td className="text-center pcm-code">{r.repair}</td>
                                <td className="text-center pcm-code">{r.cutOut}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <div className="px-3 py-2 small text-muted border-top">
                Reject rate NDT = joint yang pernah gagal RT/UT/PT dibagi joint yang diperiksa RT/UT/PT. Diurutkan dari reject rate tertinggi.
            </div>
        </div>
    );
}
