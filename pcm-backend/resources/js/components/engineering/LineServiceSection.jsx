import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { api, notify } from '../../api';
import { can } from '../../auth';
import { confirmDelete } from '../../confirm';
import { defaultProjectId, useProjectFilter } from './projectScope';
import { ActionGroup, DeleteAction, EditAction } from '../ActionIcons';
import { LineServiceFormModal } from './LineServiceFormModal';

export function LineServiceSection({
    user,
    projects = [],
    activeProject = null,
    activeProjectId = '',
    initialLines = [],
    onLinesChange,
    onToast,
}) {
    const [lines, setLines] = useState(() => (Array.isArray(initialLines) ? initialLines : []));
    const [loading, setLoading] = useState(false);
    const [search, setSearch] = useState('');
    const [filterProject] = useProjectFilter(activeProjectId);
    const [showModal, setShowModal] = useState(false);
    const [editingItem, setEditingItem] = useState(null);

    const canEdit = can(user, 'drawing.write');

    useEffect(() => {
        if (Array.isArray(initialLines) && initialLines.length > 0) {
            setLines((prev) => (prev.length > 0 ? prev : initialLines));
        }
    }, [initialLines]);

    const applyLines = useCallback((updater) => {
        setLines((prev) => {
            const next = typeof updater === 'function' ? updater(prev) : updater;
            onLinesChange?.(next);
            return next;
        });
    }, [onLinesChange]);

    const loadData = useCallback(async ({ silent = false } = {}) => {
        if (!silent) setLoading((prev) => prev || lines.length === 0);
        try {
            const data = await api.get('/line-services');
            applyLines(Array.isArray(data) ? data : []);
        } catch (err) {
            notify(err.message || 'Gagal memuat line service.');
        } finally {
            setLoading(false);
        }
    }, [applyLines, lines.length]);

    useEffect(() => {
        loadData({ silent: initialLines.length > 0 });
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    const filteredLines = useMemo(() => {
        const q = search.toLowerCase();
        return lines.filter(l => {
            if (!q) return true;
            return (
                (l.line_no || '').toLowerCase().includes(q) ||
                (l.service_name || '').toLowerCase().includes(q) ||
                (l.fluid_code || '').toLowerCase().includes(q) ||
                (l.piping_class || '').toLowerCase().includes(q)
            );
        });
    }, [lines, search]);

    const handleOpenModal = (item = null) => {
        setEditingItem(item || null);
        setShowModal(true);
    };

    const handleDelete = async (id) => {
        if (!(await confirmDelete('Hapus Line Service ini?'))) return;
        try {
            await api.delete(`/line-services/${id}`);
            applyLines((prev) => prev.filter((row) => row.id !== id));
            if (onToast) onToast('Line Service berhasil dihapus.');
        } catch (err) {
            alert(err.message || 'Gagal menghapus Line Service.');
        }
    };

    return (
        <div>
            {/* Header & Action Toolbar */}
            <div className="d-flex flex-wrap justify-content-between align-items-center gap-3 mb-4">
                <div>
                    <h2 className="h4 fw-bold text-dark mb-1">Line Service Register</h2>
                    <p className="pcm-cell-sub mb-0">
                        Master acuan line number, fluida, piping class, serta parameter desain, operasi, dan test pressure.
                    </p>
                </div>
                {canEdit && (
                    <button
                        type="button"
                        className="btn btn-primary btn-sm fw-bold px-3 py-2 text-nowrap d-inline-flex align-items-center gap-2"
                        style={{ backgroundColor: '#1e3a8a', borderColor: '#1e3a8a', color: '#ffffff' }}
                        onClick={() => handleOpenModal()}
                    >
                        <span>+ Tambah Line Service</span>
                    </button>
                )}
            </div>

            {/* Filter Toolbar */}
            <div className="pcm-filter-bar">
                <div className="pcm-filter-search" style={{ maxWidth: 'none' }}>
                    <input
                        type="search"
                        className="form-control form-control-sm"
                        placeholder="Cari line no, service, fluida, piping class..."
                        aria-label="Cari Line Service"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                    />
                </div>
            </div>

            {/* Table */}
            <div className="pcm-card">
                <div className="table-responsive">
                    <table className="table table-hover align-middle pcm-table mb-0" style={{ tableLayout: 'fixed', width: '100%' }}>
                        <colgroup>
                            <col style={{ width: '11%' }} />
                            <col style={{ width: '15%' }} />
                            <col style={{ width: '7%' }} />
                            <col style={{ width: '14%' }} />
                            <col style={{ width: '12%' }} />
                            <col style={{ width: '13%' }} />
                            <col style={{ width: '10%' }} />
                            <col style={{ width: '8%' }} />
                            {canEdit && <col style={{ width: '10%' }} />}
                        </colgroup>
                        <thead>
                            <tr>
                                <th className="text-center py-3">
                                    <span className="pcm-th-title">Line Number</span>
                                </th>
                                <th className="text-center py-3">
                                    <span className="pcm-th-title">Service Name</span>
                                </th>
                                <th className="text-center py-3">
                                    <span className="pcm-th-title">Fluid</span>
                                </th>
                                <th className="text-center py-3">
                                    <span className="pcm-th-title">Piping Class</span>
                                </th>
                                <th className="text-center py-3">
                                    <span className="pcm-th-title">Design (P / T)</span>
                                </th>
                                <th className="text-center py-3">
                                    <span className="pcm-th-title">Operating (P / T)</span>
                                </th>
                                <th className="text-center py-3">
                                    <span className="pcm-th-title">Test Pressure</span>
                                </th>
                                <th className="text-center py-3">
                                    <span className="pcm-th-title">Insulation</span>
                                </th>
                                {canEdit && (
                                    <th className="text-center py-3">
                                        <span className="pcm-th-title">Aksi</span>
                                    </th>
                                )}
                            </tr>
                        </thead>
                        <tbody>
                            {loading ? (
                                <tr>
                                    <td colSpan={canEdit ? 9 : 8} className="text-center py-4 pcm-cell-sub">
                                        Memuat data Line Service...
                                    </td>
                                </tr>
                            ) : filteredLines.length === 0 ? (
                                <tr>
                                    <td colSpan={canEdit ? 9 : 8} className="text-center py-4 pcm-cell-sub">
                                        Tidak ada Line Service yang cocok dengan filter.
                                    </td>
                                </tr>
                            ) : (
                                filteredLines.map((l) => (
                                    <tr key={l.id}>
                                        <td className="text-center">
                                            <span className="pcm-cell-id d-block">{l.line_no}</span>
                                        </td>
                                        <td className="text-center">
                                            <span className="pcm-cell-strong d-block">{l.service_name}</span>
                                        </td>
                                        <td className="text-center">
                                            <span className="pcm-chip pcm-chip--neutral pcm-code">{l.fluid_code || '-'}</span>
                                        </td>
                                        <td className="text-center">
                                            <span className="pcm-cell-strong pcm-code d-block" style={{ fontSize: '0.875rem', wordBreak: 'break-word' }}>{l.piping_class || '-'}</span>
                                        </td>
                                        <td className="text-center" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                            <span className="d-block pcm-cell-strong">{l.design_press || '-'}</span>
                                            <span className="d-block pcm-cell-sub">{l.design_temp || '-'}</span>
                                        </td>
                                        <td className="text-center" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                            <span className="d-block pcm-cell-strong">{l.operating_press || '-'}</span>
                                            <span className="d-block pcm-cell-sub">{l.operating_temp || '-'}</span>
                                        </td>
                                        <td className="text-center" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                            <span className="d-block pcm-cell-strong pcm-code">{l.test_press || '-'}</span>
                                            <span className="d-block pcm-cell-sub">({l.test_medium || 'Hydro'})</span>
                                        </td>
                                        <td className="text-center">
                                            <span className="pcm-cell-sub">{l.insulation || '-'}</span>
                                        </td>
                                        {canEdit && (
                                            <td className="text-center text-nowrap pcm-action-cell">
                                                <ActionGroup>
                                                    <EditAction onClick={() => handleOpenModal(l)} title="Ubah" />
                                                    <DeleteAction onClick={() => handleDelete(l.id)} title="Hapus" />
                                                </ActionGroup>
                                            </td>
                                        )}
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Modal Add / Edit */}
            <LineServiceFormModal
                show={showModal}
                editingItem={editingItem}
                projectId={defaultProjectId(activeProjectId, filterProject, projects)}
                onSaved={(saved, isCreated) => {
                    if (saved?.id) {
                        applyLines((prev) => {
                            const idx = prev.findIndex((row) => String(row.id) === String(saved.id));
                            return idx >= 0
                                ? [...prev.slice(0, idx), saved, ...prev.slice(idx + 1)]
                                : [...prev, saved];
                        });
                    } else {
                        loadData({ silent: true });
                    }
                    if (onToast) {
                        onToast(isCreated ? 'Line Service berhasil ditambahkan.' : 'Line Service berhasil diperbarui.');
                    }
                }}
                onClose={() => setShowModal(false)}
            />
        </div>
    );
}
