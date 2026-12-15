import React, { useMemo } from 'react';
import { naturalCompare } from '../engineering/materialCascade';

/**
 * Titik mulai kerja QC: satu baris per isometrik dengan antrian Sebelum Las
 * dan Sesudah Las. Klik membuka lembar QC isometrik (QcIsoSheet).
 */

const PRE_WELD = ['PLANNED', 'RECEIVED', 'ISSUED'];

/** Tahap QC joint, sama dengan server (CrudController::qcStage). */
export const qcStageOf = (joint) => {
    const status = String(joint.status || 'PLANNED').toUpperCase();
    const bolted = String(joint.joint_type || '').toUpperCase() === 'BOLTED';
    if (PRE_WELD.includes(status)) return 'pre';
    if (status === 'FITUP_OK') return bolted ? 'post' : 'weld';
    if (status === 'WELDED') return 'post';
    if (status === 'VISUAL_OK') return !bolted && joint.ndt_required ? 'post' : 'done';
    if (status === 'REPAIR') return 'repair';
    return 'done';
};

function Count({ value, tone, label, onClick }) {
    return (
        <button
            type="button"
            className={`pcm-qc-count pcm-qc-count--${value > 0 ? tone : 'zero'}`}
            onClick={onClick}
            title={`Buka ${label}`}
        >
            <span className="pcm-qc-count__value">{value}</span>
            <span className="pcm-qc-count__label">{label}</span>
        </button>
    );
}

export function QcIsoList({ drawings, joints, onOpen }) {
    const items = useMemo(() => {
        // Nomor drawing bisa sama di project lain: cocokkan project + nomor drawing.
        // Joint lama tanpa project mengikuti drawing yang nomornya sama.
        const isoKey = (projectId, drawingNo) => `${projectId || ''}|${String(drawingNo || '').toLowerCase()}`;
        const empty = () => ({ pre: 0, post: 0, weld: 0, repair: 0, done: 0, total: 0 });
        const byIso = {};
        const add = (key, joint) => {
            const bucket = byIso[key] || (byIso[key] = empty());
            bucket[qcStageOf(joint)] += 1;
            bucket.total += 1;
        };
        const projectsByNo = {};
        (drawings || []).forEach((d) => {
            const no = String(d.drawing_no || '').toLowerCase();
            (projectsByNo[no] = projectsByNo[no] || []).push(d.project_id);
        });
        (joints || []).forEach((joint) => {
            const no = String(joint.drawing_no || '').toLowerCase();
            if (!no) return;
            if (joint.project_id) add(isoKey(joint.project_id, no), joint);
            else if ((projectsByNo[no] || []).length === 1) add(isoKey(projectsByNo[no][0], no), joint);
        });
        return (drawings || [])
            .map((drawing) => ({ drawing, ...(byIso[isoKey(drawing.project_id, drawing.drawing_no)] || empty()) }))
            .sort((a, b) => (b.pre + b.post) - (a.pre + a.post) || naturalCompare(a.drawing.drawing_no, b.drawing.drawing_no));
    }, [drawings, joints]);

    if (items.length === 0) {
        return (
            <div className="pcm-card p-5 text-center text-muted">
                Belum ada isometrik pada project ini.
            </div>
        );
    }

    return (
        <div className="d-flex flex-column gap-2">
            {items.map(({ drawing, pre, post, weld, repair, done, total }) => {
                const percent = total ? Math.round((done / total) * 100) : 0;
                return (
                    <div key={drawing.id} className="pcm-qc-iso">
                        <button type="button" className="pcm-qc-iso__main" onClick={() => onOpen(drawing, pre > 0 || post === 0 ? 'pre' : 'post')}>
                            <span className="pcm-qc-iso__title pcm-code">{drawing.drawing_no}</span>
                            <span className="pcm-qc-iso__meta">{[drawing.sheet, drawing.line_no].filter(Boolean).join(' · ') || '-'}</span>
                            <span className="pcm-qc-iso__bar" aria-label={`${done} dari ${total} joint selesai QC`}>
                                <span style={{ width: `${percent}%` }} />
                            </span>
                            <span className="pcm-qc-iso__meta">
                                {total === 0 ? 'Belum ada joint' : `${done}/${total} selesai`}
                                {weld > 0 ? ` · ${weld} menunggu las` : ''}
                                {repair > 0 ? ` · ${repair} repair` : ''}
                            </span>
                        </button>
                        <div className="pcm-qc-iso__counts">
                            <Count value={pre} tone="warning" label="Sebelum Las" onClick={() => onOpen(drawing, 'pre')} />
                            <Count value={post} tone="primary" label="Sesudah Las" onClick={() => onOpen(drawing, 'post')} />
                        </div>
                    </div>
                );
            })}
        </div>
    );
}
