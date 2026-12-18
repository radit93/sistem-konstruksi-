import React, { useEffect, useMemo, useState } from 'react';
import { formatDateId } from '../../dates';
import { PcmSelect } from '../SearchSelect';
import { QC_PAGE_SIZE, QcSearch, TablePagination } from '../qaqc/QcLayout';
import { ActionGroup, EditAction } from '../ActionIcons';
import { formatJointSpec } from '../ConstructionChecklist';
import { RepairChip } from './jointUi';
import {
    compareJoints,
    drawingKey,
    erectionTypeLabel,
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
 * lalu pagination 15 baris seperti tabel QA/QC. Joint yang belum disetujui
 * QA/QC tampil, tetapi tidak bisa diubah.
 *
 * @param {{
 *   joints: object[],
 *   iso: string,
 *   onIsoChange: (iso: string) => void,
 *   isoLabels: Record<string, string>,
 *   showWorkType: boolean,
 *   canEdit: boolean,
 *   onEdit: (joint: object) => void,
 *   onBack: () => void,
 *   renderActions: (filtered: object[]) => React.ReactNode,
 *   emptyText: string,
 * }} props
 */
export function FabricationJointTable({ joints, iso, onIsoChange, isoLabels, showWorkType, canEdit, onEdit, onBack, renderActions, emptyText }) {
    const [spool, setSpool] = useState('');
    const [stage, setStage] = useState('');
    const [search, setSearch] = useState('');
    const [page, setPage] = useState(1);

    const sorted = useMemo(() => [...joints].sort(compareJoints), [joints]);

    const isoOptions = useMemo(() => [...countBy(sorted, (joint) => joint.drawing_no || '')]
        .sort(([a], [b]) => naturalSort(a, b)), [sorted]);
    const isoScoped = useMemo(
        () => (iso ? sorted.filter((joint) => drawingKey(joint.drawing_no) === drawingKey(iso)) : sorted),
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

    const isoTitle = iso ? (isoLabels[drawingKey(iso)] || iso) : null;
    const filtersActive = Boolean(activeSpool || stage || search.trim());

    return (
        <>
            <div className="d-flex flex-wrap align-items-center gap-3 mb-3">
                <button type="button" className="btn btn-outline-secondary btn-sm fw-bold px-3 py-2 text-nowrap d-inline-flex align-items-center gap-1" onClick={onBack}>
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <polyline points="15 18 9 12 15 6" />
                    </svg>
                    Daftar ISO
                </button>
                <div className="min-w-0 flex-grow-1">
                    <div className="fw-bold pcm-code text-truncate" style={{ color: 'var(--pcm-ink)' }}>{iso || 'Semua ISO'}</div>
                    <div className="pcm-cell-sub text-truncate">{isoTitle && isoTitle !== iso ? isoTitle : `${sorted.length} joint pada menu ini`}</div>
                </div>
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
                            {isoOptions.map(([value, count]) => <option key={value} value={value}>{value} ({count})</option>)}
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
                    <table className="table table-hover align-middle pcm-table mb-0" style={{ minWidth: '860px' }}>
                        <thead>
                            <tr>
                                <th scope="col" className="ps-3" style={{ width: '20%' }}><span className="pcm-th-title">Joint</span></th>
                                <th scope="col" style={{ width: '25%' }}><span className="pcm-th-title">Komponen</span></th>
                                <th scope="col" className="text-center" style={{ width: '15%' }}><span className="pcm-th-title">Welder / WPS</span></th>
                                <th scope="col" className="text-center" style={{ width: '16%' }}><span className="pcm-th-title">Tanggal</span></th>
                                <th scope="col" className="text-center" style={{ width: '16%' }}><span className="pcm-th-title">Tahap / Repair</span></th>
                                <th scope="col" className="text-center" style={{ width: '8%' }}><span className="pcm-th-title">Aksi</span></th>
                            </tr>
                        </thead>
                        <tbody>
                            {pageRows.map((joint) => {
                                const [tone, text] = fabStageChip(joint);
                                const bolted = isBoltedJoint(joint);
                                const locked = fabStageOf(joint) === 'qc';
                                return (
                                    <tr key={joint.id}>
                                        <td className="ps-3">
                                            <div className="fw-bold pcm-code text-nowrap" style={{ color: 'var(--pcm-ink)' }}>{jointLabel(joint)}</div>
                                            {!iso && <div className="pcm-cell-sub pcm-code text-truncate" style={{ maxWidth: '11rem' }} title={joint.drawing_no}>{joint.drawing_no}</div>}
                                            {showWorkType && <span className="pcm-chip pcm-chip--neutral mt-1">{erectionTypeLabel(joint.erection_type)}</span>}
                                        </td>
                                        <td>
                                            <div className="text-truncate" style={{ maxWidth: '13rem' }} title={`${joint.item_a || '-'} ke ${joint.item_b || '-'}`}>
                                                {joint.item_a || '-'} &rarr; {joint.item_b || '-'}
                                            </div>
                                            <div className="pcm-cell-sub text-truncate" style={{ maxWidth: '13rem' }}>
                                                {[formatJointSpec(joint), bolted ? 'Bolted' : joint.joint_type].filter(Boolean).join(' · ') || '-'}
                                            </div>
                                        </td>
                                        <td className="text-center">
                                            {bolted ? <span className="pcm-cell-sub">Tanpa las</span> : (
                                                <>
                                                    <div className="pcm-code text-nowrap" style={{ color: 'var(--pcm-ink)' }}>{joint.welder || '-'}</div>
                                                    <div className="pcm-cell-sub pcm-code text-truncate mx-auto" style={{ maxWidth: '8rem' }} title={joint.wps || undefined}>{joint.wps || '-'}</div>
                                                </>
                                            )}
                                        </td>
                                        <td className="text-center text-nowrap small">
                                            <div><span className="pcm-cell-sub">Fit-up</span> {formatDateId(joint.fit_date)}</div>
                                            {!bolted && <div><span className="pcm-cell-sub">Las</span> {formatDateId(joint.weld_date)}</div>}
                                        </td>
                                        <td className="text-center">
                                            <span className={`pcm-chip pcm-chip--${tone}`}>{text}</span>
                                            <div className="pcm-cell-sub pcm-code mt-1">{String(joint.status || 'PLANNED').toUpperCase()}</div>
                                            {joint.repair_no && <div className="mt-1"><RepairChip joint={joint} /></div>}
                                        </td>
                                        <td className="text-center text-nowrap pcm-action-cell">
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
                                    <td colSpan="6" className="text-center py-4 pcm-cell-sub">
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
