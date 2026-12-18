import React, { useEffect, useMemo, useState } from 'react';
import { QC_PAGE_SIZE, TablePagination } from '../qaqc/QcLayout';
import { ProgressBar } from '../qaqc/QcIsoList';
import { sheetLabel } from './fabricationModel';

/**
 * Daftar isometrik Fabrication, pola sama dengan Initial Check QA/QC:
 * Drawing Number, Sheet, progres joint, dan tombol Buka. Klik baris membuka
 * daftar joint isometrik itu.
 *
 * @param {{ items: Array<{ drawing: object, total: number, qc: number, ready: number, repair: number, done: number }>, onOpen: (drawing: object) => void }} props
 */
export function FabricationIsoList({ items, onOpen }) {
    const [page, setPage] = useState(1);

    const listKey = items.map((item) => item.drawing.id).join(',');
    useEffect(() => {
        setPage(1);
    }, [listKey]);

    const totalPages = Math.max(1, Math.ceil(items.length / QC_PAGE_SIZE));
    const safePage = Math.min(page, totalPages);
    const pagedItems = useMemo(() => {
        const start = (safePage - 1) * QC_PAGE_SIZE;
        return items.slice(start, start + QC_PAGE_SIZE);
    }, [items, safePage]);

    if (items.length === 0) {
        return (
            <div className="pcm-state">
                <p className="pcm-state__title">Isometrik tidak ditemukan</p>
                <p className="pcm-state__text">Ubah kata pencarian, atau tambahkan isometrik drawing di modul Engineering.</p>
            </div>
        );
    }

    return (
        <div className="pcm-card">
            <div className="table-responsive">
                <table className="table table-hover align-middle pcm-table mb-0">
                    <thead>
                        <tr>
                            <th scope="col" className="text-center" style={{ width: '38%' }}><span className="pcm-th-title">Drawing Number</span></th>
                            <th scope="col" className="text-center" style={{ width: '11%' }}><span className="pcm-th-title">Sheet</span></th>
                            <th scope="col" className="text-center" style={{ width: '35%', minWidth: '220px' }}><span className="pcm-th-title">Progres Fabrication</span></th>
                            <th scope="col" className="text-center" style={{ width: '16%' }}><span className="pcm-th-title">Aksi</span></th>
                        </tr>
                    </thead>
                    <tbody>
                        {pagedItems.map(({ drawing, total, qc, ready, repair, done }) => (
                            <tr key={drawing.id} className="pcm-row-link" onClick={() => onOpen(drawing)} title="Klik untuk membuka joint isometrik ini">
                                <td className="text-center">
                                    <div className="fw-bold pcm-code" style={{ fontSize: '0.875rem', color: 'var(--pcm-ink)' }}>{drawing.drawing_no}</div>
                                    {drawing.line_no && <div className="pcm-cell-sub">{drawing.line_no}</div>}
                                    {drawing.unregistered && <span className="pcm-chip pcm-chip--warning mt-1">Belum terdaftar di Engineering</span>}
                                </td>
                                <td className="text-center">
                                    {sheetLabel(drawing.sheet)
                                        ? <span className="fw-semibold text-nowrap" style={{ color: 'var(--pcm-ink)' }}>{sheetLabel(drawing.sheet)}</span>
                                        : <span className="pcm-cell-sub">-</span>}
                                </td>
                                <td>
                                    <div className="mx-auto" style={{ maxWidth: '260px' }}>
                                        {total === 0 ? (
                                            <span className="pcm-cell-sub">Belum ada joint</span>
                                        ) : (
                                            <>
                                                <div className="small fw-semibold mb-1" style={{ color: 'var(--pcm-ink)' }}>
                                                    {done} dari {total} selesai
                                                </div>
                                                <ProgressBar value={done} total={total} label={`Joint selesai ${drawing.drawing_no}`} />
                                                <div className="pcm-cell-sub mt-1">
                                                    {[
                                                        ready > 0 && `${ready} siap las`,
                                                        repair > 0 && `${repair} repair`,
                                                        qc > 0 && `${qc} menunggu QC`,
                                                    ].filter(Boolean).join(' · ') || 'Semua joint selesai'}
                                                </div>
                                            </>
                                        )}
                                    </div>
                                </td>
                                <td className="text-center text-nowrap" onClick={(event) => event.stopPropagation()}>
                                    <button type="button" className="btn btn-outline-primary btn-sm px-3 py-1 fw-bold" onClick={() => onOpen(drawing)}>
                                        Buka
                                    </button>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <TablePagination page={safePage} totalItems={items.length} unit="isometrik" onPageChange={setPage} />
        </div>
    );
}
