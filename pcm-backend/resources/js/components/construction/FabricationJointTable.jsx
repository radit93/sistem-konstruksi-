import React, { useEffect, useMemo, useState } from 'react';
import { PcmSelect } from '../SearchSelect';
import { QC_PAGE_SIZE, QcSearch, TablePagination } from '../qaqc/QcLayout';
import { ActionGroup, EditAction } from '../ActionIcons';
import {
    compareJoints,
    fabStageChip,
    fabStageOf,
    FAB_STAGE_FILTERS,
    isBoltedJoint,
    jointLabel,
    matchesJointSearch,
} from './fabricationModel';

const countBy = (items, keyOf) => items.reduce((map, item) => {
    const key = keyOf(item);
    if (key) map.set(key, (map.get(key) || 0) + 1);
    return map;
}, new Map());

const naturalSort = (a, b) => a.localeCompare(b, undefined, { numeric: true });


/**
 * Daftar joint Fabrication dengan filter ISO, Spool, Tahap, dan pencarian,
 * lalu pagination 15 baris seperti tabel QA/QC. Tabel ringkas satu baris per joint;
 * klik baris untuk membuka popup detail + edit. Joint yang belum disetujui QA/QC
 * tampil dan bisa dilihat, tetapi tidak bisa diubah.
 *
 * @param {{
 *   joints: object[],
 *   iso: string,
 *   onIsoChange: (iso: string) => void,
 *   isoLabels: Record<string, { title: string, option: string, sub: string, drawingId: number|null }>,
 *   canEdit: boolean,
 *   onOpen: (joint: object) => void,
 *   onEdit: (joint: object) => void,
 *   onBack: () => void,
 *   renderActions: (filtered: object[]) => React.ReactNode,
 *   emptyText: string,
 * }} props
 */
export function FabricationJointTable({ joints, iso, onIsoChange, isoLabels, canEdit, onOpen, onEdit, onBack, renderActions, emptyText }) {
    const [spool, setSpool] = useState('');
    const [stage, setStage] = useState('');
    const [search, setSearch] = useState('');
    const [page, setPage] = useState(1);
    const columnCount = iso ? 5 : 6;

    const sorted = useMemo(() => [...joints].sort(compareJoints), [joints]);

    const isoOptionLabel = (key) => isoLabels[key]?.option || String(key || '').replace(/^[dn]:/, '');
    const isoOptions = useMemo(() => [...countBy(sorted, (joint) => joint.iso_key || '')]
        .sort(([a], [b]) => naturalSort(isoOptionLabel(a), isoOptionLabel(b))), [sorted, isoLabels]);
    const isoScoped = useMemo(
        () => (iso ? sorted.filter((joint) => joint.iso_key === iso) : sorted),
        [sorted, iso]
    );

    const spoolOptions = useMemo(() => [...countBy(isoScoped, (joint) => joint.spool_no || '')]
        .sort(([a], [b]) => naturalSort(a, b)), [isoScoped]);
    // Spool yang tidak ada di ISO terpilih kembali ke "semua".
    const activeSpool = spoolOptions.some(([value]) => value === spool) ? spool : '';
    const spoolScoped = useMemo(
        () => (activeSpool ? isoScoped.filter((joint) => joint.spool_no === activeSpool) : isoScoped),
        [isoScoped, activeSpool]
    );

    const stageCounts = useMemo(() => countBy(spoolScoped, fabStageOf), [spoolScoped]);
    const filtered = useMemo(() => {
        const query = search.trim().toLowerCase();
        return spoolScoped.filter((joint) => (!stage || fabStageOf(joint) === stage) && matchesJointSearch(joint, query));
    }, [spoolScoped, stage, search]);

    useEffect(() => {
        setPage(1);
    }, [iso, activeSpool, stage, search]);

    const totalPages = Math.max(1, Math.ceil(filtered.length / QC_PAGE_SIZE));
    const safePage = Math.min(page, totalPages);
    const pageRows = useMemo(() => {
        const start = (safePage - 1) * QC_PAGE_SIZE;
        return filtered.slice(start, start + QC_PAGE_SIZE);
    }, [filtered, safePage]);

    const isoInfo = iso ? isoLabels[iso] : null;
    const filtersActive = Boolean(activeSpool || stage || search.trim());

    return (
        <>
            <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
                <nav aria-label="Lokasi" className="min-w-0 flex-grow-1 d-flex align-items-center gap-2 small">
                    <button type="button" className="btn btn-link p-0 fw-bold text-decoration-none text-nowrap" onClick={onBack}>
                        Daftar ISO
                    </button>
                    <span className="pcm-cell-sub" aria-hidden="true">/</span>
                    <span className="fw-bold pcm-code text-truncate" style={{ color: 'var(--pcm-ink)' }} aria-current="page" title={isoInfo?.title || undefined}>
                        {iso ? (isoInfo?.title || isoOptionLabel(iso)) : 'Semua ISO'}
                    </span>
                    {isoInfo?.sub && <span className="pcm-cell-sub text-truncate d-none d-md-inline">· {isoInfo.sub}</span>}
                </nav>
                <div className="d-flex flex-wrap align-items-center gap-2">
                    {filtersActive && (
                        <button type="button" className="btn btn-outline-secondary btn-sm fw-bold px-3 py-2 text-nowrap" onClick={() => { setSpool(''); setStage(''); setSearch(''); }}>
                            Reset Filter
                        </button>
                    )}
                    {renderActions(filtered)}
                </div>
            </div>

            <div className="pcm-card p-3 mb-3">
                <div className="row g-2 align-items-center">
                    <div className="col-12 col-xl-4">
                        <QcSearch value={search} onChange={setSearch} placeholder="Cari spool, joint, welder, WPS..." ariaLabel="Cari joint" />
                    </div>
                    <div className="col-12 col-md-6 col-xl-4">
                        <PcmSelect value={iso} onChange={(event) => onIsoChange(event.target.value)} ariaLabel="Filter ISO drawing" clearable={false}>
                            <option value="">Semua ISO</option>
                            {isoOptions.map(([value, count]) => <option key={value} value={value}>{isoOptionLabel(value)} ({count})</option>)}
                        </PcmSelect>
                    </div>
                    <div className="col-6 col-md-3 col-xl-2">
                        <PcmSelect value={activeSpool} onChange={(event) => setSpool(event.target.value)} ariaLabel="Filter spool" clearable={false}>
                            <option value="">Semua Spool</option>
                            {spoolOptions.map(([value, count]) => <option key={value} value={value}>{value} ({count})</option>)}
                        </PcmSelect>
                    </div>
                    <div className="col-6 col-md-3 col-xl-2">
                        <PcmSelect value={stage} onChange={(event) => setStage(event.target.value)} ariaLabel="Filter tahap" clearable={false} searchable={false}>
                            <option value="">Semua Tahap</option>
                            {FAB_STAGE_FILTERS.map(([value, label]) => (
                                <option key={value} value={value}>{label} ({stageCounts.get(value) || 0})</option>
                            ))}
                        </PcmSelect>
                    </div>
                </div>
            </div>

            <div className="pcm-card">
                <div className="table-responsive">
                    <table className="table align-middle pcm-table mb-0" style={{ minWidth: '640px' }}>
                        <thead>
                            <tr>
                                <th scope="col" className="ps-3"><span className="pcm-th-title">Joint</span></th>
                                {!iso && <th scope="col"><span className="pcm-th-title">ISO</span></th>}
                                <th scope="col"><span className="pcm-th-title">Komponen</span></th>
                                <th scope="col"><span className="pcm-th-title">Welder</span></th>
                                <th scope="col" className="text-center"><span className="pcm-th-title">Tahap</span></th>
                                <th scope="col" className="text-center" style={{ width: '6rem' }}><span className="pcm-th-title">Aksi</span></th>
                            </tr>
                        </thead>
                        <tbody>
                            {pageRows.map((joint) => {
                                const [tone, text] = fabStageChip(joint);
                                const locked = fabStageOf(joint) === 'qc';
                                return (
                                    <tr key={joint.id} className="pcm-row-link" style={{ cursor: 'pointer' }} onClick={() => onOpen(joint)} title="Klik untuk melihat detail joint">
                                        <td className="ps-3 text-nowrap">
                                            <button
                                                type="button"
                                                className="btn btn-link p-0 fw-bold pcm-code text-decoration-none"
                                                style={{ color: 'var(--pcm-ink)' }}
                                                aria-label={`Lihat detail joint ${jointLabel(joint)}`}
                                                onClick={(event) => { event.stopPropagation(); onOpen(joint); }}
                                            >
                                                {jointLabel(joint)}
                                            </button>
                                        </td>
                                        {!iso && <td className="pcm-code text-nowrap text-truncate" style={{ maxWidth: '14rem' }} title={isoOptionLabel(joint.iso_key)}>{isoOptionLabel(joint.iso_key) || '-'}</td>}
                                        <td className="text-nowrap text-truncate" style={{ maxWidth: '16rem' }} title={`${joint.item_a || '-'} ke ${joint.item_b || '-'}`}>
                                            {joint.item_a || '-'} &rarr; {joint.item_b || '-'}
                                        </td>
                                        <td className="pcm-code text-nowrap">{isBoltedJoint(joint) ? <span className="pcm-cell-sub">Tanpa las</span> : (joint.welder || '-')}</td>
                                        <td className="text-center text-nowrap"><span className={`pcm-chip pcm-chip--${tone}`}>{text}</span></td>
                                        <td className="text-center text-nowrap pcm-action-cell" onClick={(event) => event.stopPropagation()}>
                                            <ActionGroup>
                                                {canEdit && !locked ? (
                                                    <EditAction onClick={() => onEdit(joint)} title="Isi data pengelasan dan repair" />
                                                ) : (
                                                    <span className="pcm-cell-sub" title={locked ? 'Menunggu Initial Check QA/QC' : undefined}>-</span>
                                                )}
                                            </ActionGroup>
                                        </td>
                                    </tr>
                                );
                            })}
                            {pageRows.length === 0 && (
                                <tr>
                                    <td colSpan={columnCount} className="text-center py-4 pcm-cell-sub">
                                        {sorted.length === 0 ? emptyText : 'Tidak ada joint yang sesuai dengan filter.'}
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
                <TablePagination page={safePage} totalItems={filtered.length} unit="joint" onPageChange={setPage} />
            </div>
        </>
    );
}
