import React, { useEffect, useMemo, useState } from 'react';
import { QC_PAGE_SIZE, TablePagination } from './QcLayout';

/**
 * Daftar isometrik untuk dua tahap QA-QC (satu menu sidebar per tahap):
 * - check: Initial Check — jumlah joint yang sudah disetujui QC (Welder, Type, Method).
 * - test : Post-Weld Test — joint lolos, perlu test, dan yang belum dilas Fabrication.
 * Urutan isometrik sama dengan tabel Isometric Drawing Engineering.
 * Klik baris atau tombol membuka lembar tahap itu (QcIsoSheet).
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

/** "Sheet 1 of 5" ditulis ringkas "1 of 5", sama dengan tabel Isometric Drawing Engineering dan Excel. */
const sheetLabel = (sheet) => String(sheet || '').replace(/^\s*sheet\s*/i, '').trim();

export function ProgressBar({ value, total, label, tone = 'primary' }) {
    const pct = total > 0 ? Math.round((value / total) * 100) : 0;
    return (
        <div
            style={{ height: '6px', background: 'var(--pcm-line-soft)', borderRadius: 'var(--pcm-radius-chip)', overflow: 'hidden' }}
            role="progressbar"
            aria-label={label}
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
        >
            <div
                style={{
                    height: '100%',
                    width: `${pct}%`,
                    background: total > 0 && value === total ? 'var(--pcm-success)' : `var(--pcm-${tone})`,
                    borderRadius: 'inherit',
                    transition: 'width .2s ease',
                }}
            />
        </div>
    );
}

export function QcIsoList({ drawings, joints, stage = 'check', onOpen }) {
    const [page, setPage] = useState(1);
    const isCheck = stage === 'check';

    const items = useMemo(() => {
        const isoKey = (projectId, drawingNo) => `${projectId || ''}|${String(drawingNo || '').toLowerCase()}`;
        const empty = () => ({ pre: 0, weld: 0, post: 0, repair: 0, done: 0, rejected: 0, total: 0 });
        const byIso = {};
        const add = (key, joint) => {
            const bucket = byIso[key] || (byIso[key] = empty());
            const jointStage = qcStageOf(joint);
            bucket[jointStage] += 1;
            if (jointStage === 'pre' && joint.fitup_qc_status === 'REJECTED') bucket.rejected += 1;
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
            .map((drawing) => ({ drawing, ...(byIso[isoKey(drawing.project_id, drawing.drawing_no)] || empty()) }));
    }, [drawings, joints]);

    // Halaman tetap saat data diperbarui setelah simpan; kembali ke 1 hanya bila daftar/tahap berganti.
    const listKey = (drawings || []).map((d) => d.id).join(',');
    useEffect(() => {
        setPage(1);
    }, [listKey, stage]);

    const totalPages = Math.max(1, Math.ceil(items.length / QC_PAGE_SIZE));
    const safePage = Math.min(page, totalPages);
    const pagedItems = useMemo(() => {
        const start = (safePage - 1) * QC_PAGE_SIZE;
        return items.slice(start, start + QC_PAGE_SIZE);
    }, [items, safePage]);

    if (items.length === 0) {
        return (
            <div className="pcm-state">
                <p className="pcm-state__title">Belum ada isometrik pada project ini</p>
                <p className="pcm-state__text">Tambahkan isometrik drawing di modul Engineering terlebih dahulu.</p>
            </div>
        );
    }

    return (
        <div className="pcm-card">
            <div className="table-responsive">
                <table className="table table-hover align-middle pcm-table mb-0">
                    <thead>
                        <tr>
                            <th scope="col" className="text-center" style={{ width: '38%' }}>
                                <span className="pcm-th-title">Drawing Number</span>
                            </th>
                            <th scope="col" className="text-center" style={{ width: '11%' }}>
                                <span className="pcm-th-title">Sheet</span>
                            </th>
                            <th scope="col" className="text-center" style={{ width: '35%', minWidth: '200px' }}>
                                <span className="pcm-th-title">{isCheck ? 'Joint Dicek' : 'Hasil Test'}</span>
                            </th>
                            <th scope="col" className="text-center" style={{ width: '16%' }}>
                                <span className="pcm-th-title">Aksi</span>
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {pagedItems.map((item) => {
                            const { drawing, pre, weld, post, repair, done, rejected, total } = item;
                            const checked = total - pre;
                            const notWelded = pre + weld;
                            return (
                                <tr
                                    key={drawing.id}
                                    className="pcm-row-link"
                                    onClick={() => onOpen(drawing)}
                                    title={isCheck ? 'Klik untuk Initial Check joint' : 'Klik untuk mengisi Post-Weld Test'}
                                >
                                    <td className="text-center">
                                        <div className="fw-bold pcm-code" style={{ fontSize: '0.875rem', color: 'var(--pcm-ink)' }}>
                                            {drawing.drawing_no}
                                        </div>
                                        {drawing.line_no && <div className="pcm-cell-sub">{drawing.line_no}</div>}
                                    </td>
                                    <td className="text-center">
                                        {sheetLabel(drawing.sheet) ? (
                                            <span className="fw-semibold text-nowrap" style={{ color: 'var(--pcm-ink)' }}>{sheetLabel(drawing.sheet)}</span>
                                        ) : (
                                            <span className="pcm-cell-sub" title="Sheet belum diisi di form drawing Engineering">-</span>
                                        )}
                                    </td>
                                    <td>
                                        <div className="mx-auto" style={{ maxWidth: '260px' }}>
                                            {total === 0 ? (
                                                <span className="pcm-cell-sub">Belum ada joint</span>
                                            ) : isCheck ? (
                                                <>
                                                    <div className="d-flex justify-content-between align-items-center small mb-1">
                                                        <span className="fw-semibold" style={{ color: 'var(--pcm-ink)' }}>
                                                            {checked} dari {total} disetujui
                                                        </span>
                                                        {rejected > 0 && <span className="text-danger fw-semibold">{rejected} ditolak</span>}
                                                    </div>
                                                    <ProgressBar value={checked} total={total} label={`Joint disetujui ${drawing.drawing_no}`} />
                                                </>
                                            ) : (
                                                <>
                                                    <div className="small mb-1" style={{ color: 'var(--pcm-ink)' }}>
                                                        <span className="fw-semibold">{done} lolos</span>
                                                        {post > 0 && <span className="fw-semibold" style={{ color: 'var(--pcm-primary)' }}> · {post} perlu test</span>}
                                                        {repair > 0 && <span className="fw-semibold text-danger"> · {repair} repair</span>}
                                                        {notWelded > 0 && <span className="pcm-cell-sub"> · {notWelded} belum dilas</span>}
                                                    </div>
                                                    <ProgressBar value={done} total={total} label={`Joint lolos test ${drawing.drawing_no}`} tone="primary" />
                                                </>
                                            )}
                                        </div>
                                    </td>
                                    <td className="text-center text-nowrap" onClick={(e) => e.stopPropagation()}>
                                        <button
                                            type="button"
                                            className="btn btn-outline-primary btn-sm px-3 py-1 fw-bold"
                                            onClick={() => onOpen(drawing)}
                                        >
                                            {isCheck ? 'Checking' : 'Isi Test'}
                                        </button>
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
            <TablePagination
                page={safePage}
                totalItems={items.length}
                unit="isometrik"
                onPageChange={setPage}
            />
        </div>
    );
}
