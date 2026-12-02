import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { api } from '../../api';
import { can } from '../../auth';
import { confirmDelete } from '../../confirm';
import { MaterialDocumentsModal } from './MaterialDocumentsModal';
import { MaterialReportModal } from './MaterialReportModal';
import { PcmSelect, SearchSelect } from '../SearchSelect';
import { defaultProjectId, scopeRows } from '../engineering/projectScope';
import { asList, integerInputProps, keepAreaForSite, storageAreasFor, storageSiteName, useMaterialMasters, withCurrent } from './useMaterialMasters';

export function MaterialReceivingSection({
    user,
    onToast,
    projects = [],
    activeProjectId = '',
    filterProject = 'ALL',
}) {
    const [receivings, setReceivings] = useState([]);
    const [standards, setStandards] = useState([]);
    const masters = useMaterialMasters();
    const { categories, units } = masters;
    const [lineNumbers, setLineNumbers] = useState([]);
    const [loading, setLoading] = useState(false);
    const [search, setSearch] = useState('');
    const [filterStatus, setFilterStatus] = useState('ALL');
    const [filterStorage, setFilterStorage] = useState('ALL');

    const [showModal, setShowModal] = useState(false);
    const [editingItem, setEditingItem] = useState(null);
    const [formLoading, setFormLoading] = useState(false);
    const [formError, setFormError] = useState('');
    const [documentSubject, setDocumentSubject] = useState(null);
    const [reportOpen, setReportOpen] = useState(false);

    const [form, setForm] = useState({
        arrival_date: new Date().toISOString().split('T')[0],
        shipment_no: '',
        line_no: '',
        po_no: '',
        vendor: '',
        item_name: '',
        category: 'PIPE',
        material_standard_id: '',
        description: '',
        specification: 'ASTM A106 Gr. B',
        size: '4"',
        schedule_rating: 'Sch 40',
        heat_no: '',
        mtc_no: '',
        qty: 1,
        unit: 'meter',
        packing_type: '',
        storage_site: 'WORKSHOP',
        storage_type: 'OPEN_YARD',
        storage_location: 'Laydown Yard Bay 01',
        work_location: '',
        remarks: ''
    });

    const canEdit = can(user, 'stock.write');

    const loadData = useCallback(async () => {
        setLoading(true);
        try {
            const data = await api.get('/material-receivings');
            setReceivings(Array.isArray(data) ? data : []);
        } catch (err) {
            console.error('Failed to load material receivings:', err);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadData();
    }, [loadData]);

    useEffect(() => {
        let active = true;

        api.get('/material-standards')
            .then((standardData) => {
                if (active) setStandards(asList(standardData));
            })
            .catch((err) => console.error('Failed to load material standards:', err));

        return () => {
            active = false;
        };
    }, []);

    const formProjectId = editingItem?.project_id
        ?? defaultProjectId(activeProjectId, filterProject, projects);

    useEffect(() => {
        if (!showModal) return undefined;
        let active = true;
        const query = formProjectId ? `?project_id=${encodeURIComponent(formProjectId)}` : '';
        api.get(`/material-masters/line-numbers${query}`)
            .then((data) => { if (active) setLineNumbers(asList(data)); })
            .catch((err) => console.error('Failed to load line numbers:', err));
        return () => {
            active = false;
        };
    }, [showModal, formProjectId]);

    const siteAreas = storageAreasFor(masters, form.storage_site);
    const siteName = (code) => storageSiteName(masters, code);

    const handleSiteChange = (siteCode) => {
        setForm((prev) => ({
            ...prev,
            storage_site: siteCode,
            storage_location: keepAreaForSite(masters, siteCode, prev.storage_location),
        }));
    };

    const scoped = useMemo(
        () => scopeRows(receivings, activeProjectId, filterProject),
        [receivings, activeProjectId, filterProject]
    );

    const stats = useMemo(() => {
        const total = scoped.length;
        const accepted = scoped.filter(r => r.status === 'ACCEPTED').length;
        const pending = scoped.filter(r => r.status === 'RECEIVED' || r.status === 'REQUESTED' || r.status === 'INSPECTED').length;
        const openYardCount = scoped.filter(r => r.storage_type === 'OPEN_YARD').length;
        const warehouseCount = scoped.filter(r => r.storage_type === 'WAREHOUSE').length;
        return { total, accepted, pending, openYardCount, warehouseCount };
    }, [scoped]);

    const filtered = useMemo(() => {
        const q = search.toLowerCase();
        return scoped.filter(r => {
            const matchSearch = !q ||
                (r.shipment_no || '').toLowerCase().includes(q) ||
                (r.po_no || '').toLowerCase().includes(q) ||
                (r.vendor || '').toLowerCase().includes(q) ||
                (r.item_name || '').toLowerCase().includes(q) ||
                (r.specification || '').toLowerCase().includes(q) ||
                (r.material_standard?.code || '').toLowerCase().includes(q) ||
                (r.heat_no || '').toLowerCase().includes(q) ||
                (r.mtc_no || '').toLowerCase().includes(q);

            const matchStatus = filterStatus === 'ALL' || r.status === filterStatus;
            const matchStorage = filterStorage === 'ALL' || r.storage_type === filterStorage;
            return matchSearch && matchStatus && matchStorage;
        });
    }, [receivings, search, filterStatus, filterStorage]);

    const handleOpenModal = (item = null) => {
        setFormError('');
        if (item) {
            setEditingItem(item);
            setForm({
                arrival_date: item.arrival_date || '',
                shipment_no: item.shipment_no || '',
                line_no: item.line_no || '',
                po_no: item.po_no || '',
                vendor: item.vendor || '',
                item_name: item.item_name || '',
                category: item.category || 'PIPE',
                material_standard_id: item.material_standard_id || '',
                description: item.description || '',
                specification: item.specification || '',
                size: item.size || '',
                schedule_rating: item.schedule_rating || '',
                heat_no: item.heat_no || '',
                mtc_no: item.mtc_no || '',
                qty: parseFloat(item.qty) || 1,
                unit: item.unit || 'meter',
                packing_type: item.packing_type || '',
                storage_site: item.storage_site || 'WORKSHOP',
                storage_type: item.storage_type || 'OPEN_YARD',
                storage_location: item.storage_location || '',
                work_location: item.work_location || '',
                remarks: item.remarks || ''
            });
        } else {
            setEditingItem(null);
            setForm({
                arrival_date: new Date().toISOString().split('T')[0],
                shipment_no: `SJ-${Date.now().toString().slice(-4)}`,
                line_no: '',
                po_no: 'PO-2428-MAT-001',
                vendor: '',
                item_name: '',
                category: 'PIPE',
                material_standard_id: '',
                description: '',
                specification: 'ASTM A106 Gr. B',
                size: '4"',
                schedule_rating: 'Sch 40',
                heat_no: '',
                mtc_no: '',
                qty: 1,
                unit: 'meter',
                packing_type: '',
                storage_site: 'WORKSHOP',
                storage_type: 'OPEN_YARD',
                storage_location: 'Laydown Yard Bay 01',
                work_location: '',
                remarks: ''
            });
        }
        setShowModal(true);
    };

    const handleCloseModal = () => {
        setShowModal(false);
        setEditingItem(null);
        setFormError('');
    };

    const handleStandardChange = (standardId) => {
        const standard = standards.find((item) => String(item.id) === String(standardId));

        if (!standard) {
            setForm((prev) => ({ ...prev, material_standard_id: '' }));
            return;
        }

        const isPipe = (standard.category || '').toLowerCase() === 'pipe';

        setForm((prev) => ({
            ...prev,
            material_standard_id: standard.id,
            category: (standard.category || prev.category).toUpperCase(),
            specification: standard.specification || prev.specification,
            schedule_rating: standard.schedule && !standard.schedule.includes('/')
                ? standard.schedule
                : prev.schedule_rating,
            unit: isPipe ? 'meter' : (prev.unit === 'meter' ? 'pcs' : prev.unit),
        }));
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setFormLoading(true);
        setFormError('');

        const payload = {
            ...form,
            material_standard_id: form.material_standard_id || null,
        };

        if (!editingItem) {
            const projectId = defaultProjectId(activeProjectId, filterProject, projects);
            if (projectId) payload.project_id = projectId;
        }

        try {
            if (editingItem) {
                await api.put(`/material-receivings/${editingItem.id}`, payload);
            } else {
                await api.post('/material-receivings', payload);
            }
            handleCloseModal();
            loadData();
            if (onToast) onToast();
        } catch (err) {
            setFormError(err.message || 'Gagal menyimpan data penerimaan material.');
        } finally {
            setFormLoading(false);
        }
    };

    const handleDelete = async (id) => {
        if (!(await confirmDelete('Yakin ingin menghapus pencatatan penerimaan material ini?'))) return;
        try {
            await api.del(`/material-receivings/${id}`);
            loadData();
            if (onToast) onToast();
        } catch (err) {
            alert('Gagal menghapus: ' + err.message);
        }
    };

    const handleRequestInspection = async (id) => {
        try {
            await api.post(`/material-receivings/${id}/request-inspection`, {});
            loadData();
            if (onToast) onToast();
        } catch (err) {
            alert('Gagal meminta inspeksi: ' + err.message);
        }
    };

    return (
        <div className="section-material-receiving">
            {/* Header Title & Subtitle */}
            <div className="mb-4">
                <h2 className="h3 fw-bolder text-dark mb-0" style={{ letterSpacing: '-0.02em' }}>
                    Material Receiving Report
                </h2>
                <p className="text-muted small mt-1 mb-0">
                    Kode WBS 26-00-MAT-000 (FE) / MAT-006 (BE) — Penerimaan material dari vendor, verifikasi Surat Jalan, Packing List, Heat Number, dan Mill Test Certificate (MTC).
                </p>
            </div>
            
            <div className="d-flex justify-content-end mb-4 gap-2">
                <button
                    type="button"
                    className="btn btn-outline-primary btn-sm"
                    onClick={() => setReportOpen(true)}
                >
                    Cetak Laporan
                </button>
                {canEdit && (
                    <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => handleOpenModal()}
                    >
                        + Catat Material Masuk
                    </button>
                )}
            </div>

            {/* Metric KPI Cards */}
            <div className="row g-3 mb-4">
                <div className="col-12 col-sm-6 col-xl-3">
                    <div className="card h-100 border-0 shadow-sm" style={{ borderLeft: '4px solid #1d4ed8' }}>
                        <div className="card-body py-3">
                            <span className="text-muted small text-uppercase fw-bold">Total Batch Masuk</span>
                            <div className="d-flex align-items-baseline gap-2 mt-1">
                                <span className="h3 mb-0 fw-bold text-dark">{stats.total}</span>
                                <span className="text-muted small">Surat Jalan / Shipment</span>
                            </div>
                        </div>
                    </div>
                </div>
                <div className="col-12 col-sm-6 col-xl-3">
                    <div className="card h-100 border-0 shadow-sm" style={{ borderLeft: '4px solid #15803d' }}>
                        <div className="card-body py-3">
                            <span className="text-muted small text-uppercase fw-bold">Lolos QC (Accepted)</span>
                            <div className="d-flex align-items-baseline gap-2 mt-1">
                                <span className="h3 mb-0 fw-bold text-success">{stats.accepted}</span>
                                <span className="text-muted small">Batch siap pakai</span>
                            </div>
                        </div>
                    </div>
                </div>
                <div className="col-12 col-sm-6 col-xl-3">
                    <div className="card h-100 border-0 shadow-sm" style={{ borderLeft: '4px solid #b45309' }}>
                        <div className="card-body py-3">
                            <span className="text-muted small text-uppercase fw-bold">Pending QC / Karantina</span>
                            <div className="d-flex align-items-baseline gap-2 mt-1">
                                <span className="h3 mb-0 fw-bold text-warning">{stats.pending}</span>
                                <span className="text-muted small">Perlu inspeksi</span>
                            </div>
                        </div>
                    </div>
                </div>
                <div className="col-12 col-sm-6 col-xl-3">
                    <div className="card h-100 border-0 shadow-sm" style={{ borderLeft: '4px solid #64748b' }}>
                        <div className="card-body py-3">
                            <span className="text-muted small text-uppercase fw-bold">Distribusi Penyimpanan</span>
                            <div className="d-flex align-items-baseline gap-2 mt-1">
                                <span className="h5 mb-0 fw-bold text-dark">{stats.openYardCount}</span>
                                <span className="text-muted small">Yard /</span>
                                <span className="h5 mb-0 fw-bold text-dark">{stats.warehouseCount}</span>
                                <span className="text-muted small">Warehouse</span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* Filter & Search Bar */}
            <div className="card border-0 shadow-sm mb-4">
                <div className="card-body py-3">
                    <div className="row g-2 align-items-center">
                        <div className="col-12 col-md-5">
                            <input
                                type="text"
                                className="form-control"
                                placeholder="Cari Surat Jalan, PO, Vendor, Item, Heat No, atau MTC..."
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                            />
                        </div>
                        <div className="col-6 col-md-3">
                            <PcmSelect
                                
                                value={filterStatus}
                                onChange={(e) => setFilterStatus(e.target.value)}
                            >
                                <option value="ALL">Semua Status QC</option>
                                <option value="RECEIVED">RECEIVED (Baru Tiba)</option>
                                <option value="REQUESTED">REQUESTED (Menunggu QC)</option>
                                <option value="ACCEPTED">ACCEPTED (Lolos)</option>
                                <option value="HOLD">HOLD (Ditahan)</option>
                                <option value="REJECTED">REJECTED (NCR)</option>
                                <option value="INSPECTED">INSPECTED (Legacy)</option>
                            </PcmSelect>
                        </div>
                        <div className="col-6 col-md-2">
                            <PcmSelect
                                
                                value={filterStorage}
                                onChange={(e) => setFilterStorage(e.target.value)}
                            >
                                <option value="ALL">Semua Lokasi</option>
                                <option value="OPEN_YARD">Open Yard</option>
                                <option value="WAREHOUSE">Warehouse</option>
                            </PcmSelect>
                        </div>
                        <div className="col-12 col-md-2 text-md-end text-muted small">
                            {filtered.length} dari {scoped.length} batch
                        </div>
                    </div>
                </div>
            </div>

            {/* Data Table */}
            <div className="card border-0 shadow-sm">
                <div className="card-body p-0">
                    <div className="table-responsive">
                        <table className="table table-hover align-middle mb-0" style={{ fontSize: '0.92rem' }}>
                            <thead className="table-light text-muted text-uppercase" style={{ fontSize: '0.78rem', letterSpacing: '0.5px' }}>
                                <tr>
                                    <th className="px-3 py-3">Tgl Tiba</th>
                                    <th className="py-3">No. Shipment / PO</th>
                                    <th className="py-3">Vendor</th>
                                    <th className="py-3">Item & Deskripsi</th>
                                    <th className="py-3">Spec / ASTM</th>
                                    <th className="py-3">Ukuran / Rating</th>
                                    <th className="py-3 text-center">Heat No / MTC</th>
                                    <th className="py-3 text-end">Qty Diterima</th>
                                    <th className="py-3">Lokasi Simpan</th>
                                    <th className="py-3 text-center">Status</th>
                                    {canEdit && <th className="px-3 py-3 text-end">Aksi</th>}
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <tr>
                                        <td colSpan={canEdit ? 11 : 10} className="text-center py-4 text-muted">
                                            Memuat data material receiving...
                                        </td>
                                    </tr>
                                ) : filtered.length === 0 ? (
                                    <tr>
                                        <td colSpan={canEdit ? 11 : 10} className="text-center py-4 text-muted">
                                            Tidak ada data penerimaan material yang sesuai kriteria pencarian.
                                        </td>
                                    </tr>
                                ) : (
                                    filtered.map((item) => (
                                        <tr key={item.id}>
                                            <td className="px-3 text-nowrap fw-semibold text-secondary">
                                                {item.arrival_date}
                                            </td>
                                            <td>
                                                <div className="fw-bold text-dark">{item.shipment_no}</div>
                                                <div className="text-muted small">{item.po_no}</div>
                                                {item.line_no && (
                                                    <div className="text-muted small font-monospace">Line {item.line_no}</div>
                                                )}
                                            </td>
                                            <td className="text-nowrap">{item.vendor}</td>
                                            <td>
                                                <div className="fw-semibold text-dark">{item.item_name}</div>
                                                <div className="text-muted small">{item.category || 'PIPE'}</div>
                                                <div className="text-muted small text-truncate" style={{ maxWidth: '240px' }} title={item.description}>
                                                    {item.description}
                                                </div>
                                            </td>
                                            <td>
                                                <span className="badge bg-light text-dark border">
                                                    {item.specification}
                                                </span>
                                                {item.material_standard?.code && (
                                                    <div className="text-muted small font-monospace mt-1">
                                                        {item.material_standard.code}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="text-nowrap">
                                                {item.size} {item.schedule_rating ? `(${item.schedule_rating})` : ''}
                                                {item.packing_type && (
                                                    <div className="text-muted small">Packing: {item.packing_type}</div>
                                                )}
                                            </td>
                                            <td className="text-center">
                                                <span className="badge bg-secondary font-monospace">
                                                    {item.heat_no}
                                                </span>
                                                {item.mtc_no && (
                                                    <div className="text-muted small font-monospace mt-1">
                                                        {item.mtc_no}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="text-end text-nowrap fw-bold text-dark">
                                                {parseFloat(item.qty).toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 2 })} {item.unit}
                                            </td>
                                            <td className="text-nowrap">
                                                <span className={`badge ${item.storage_type === 'OPEN_YARD' ? 'bg-primary' : 'bg-info text-dark'}`}>
                                                    {item.storage_type === 'OPEN_YARD' ? 'Open Yard' : 'Warehouse'}
                                                </span>
                                                <div className="text-muted small mt-1">{siteName(item.storage_site)} · {item.storage_location}</div>
                                                {item.work_location && <div className="text-muted small">Kerja: {item.work_location}</div>}
                                            </td>
                                            <td className="text-center text-nowrap">
                                                <span className={`badge ${
                                                    item.status === 'ACCEPTED' ? 'bg-success' :
                                                    item.status === 'REJECTED' ? 'bg-danger' :
                                                    item.status === 'REQUESTED' || item.status === 'INSPECTED' ? 'bg-info text-dark' :
                                                    item.status === 'HOLD' ? 'bg-warning text-dark' : 'bg-secondary'
                                                }`}>
                                                    {item.status}
                                                </span>
                                            </td>
                                            {canEdit && (
                                                <td className="px-3 text-end text-nowrap">
                                                    {['RECEIVED', 'HOLD', 'REJECTED'].includes(item.status) && (
                                                        <button
                                                            type="button"
                                                            className="btn btn-sm btn-outline-primary me-1 py-1 px-2"
                                                            onClick={() => handleRequestInspection(item.id)}
                                                        >
                                                            Minta Inspeksi
                                                        </button>
                                                    )}
                                                    <button
                                                        type="button"
                                                        className="btn btn-sm btn-outline-primary me-1 py-1 px-2"
                                                        onClick={() => setDocumentSubject(item)}
                                                    >
                                                        Dokumen {item.documents?.length ? `(${item.documents.length})` : ''}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="btn btn-sm btn-outline-secondary me-1 py-1 px-2"
                                                        onClick={() => handleOpenModal(item)}
                                                    >
                                                        Edit
                                                    </button>
                                                    {!item.storing && !(item.inspections || []).length && (
                                                        <button
                                                            type="button"
                                                            className="btn btn-sm btn-outline-danger py-1 px-2"
                                                            onClick={() => handleDelete(item.id)}
                                                        >
                                                            Hapus
                                                        </button>
                                                    )}
                                                </td>
                                            )}
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>

            {/* Modal Input/Edit Form */}
            {showModal && (
                <div className="modal show d-block pcm-modal" tabIndex="-1" style={{ backgroundColor: 'rgba(15, 23, 42, 0.72)' }}>
                    <div className="modal-dialog modal-lg modal-dialog-centered">
                        <div className="modal-content border-0 shadow pcm-modal-content">
                            <div className="modal-header bg-white border-bottom px-4 py-3">
                                <h5 className="modal-title fw-bold text-dark">
                                    {editingItem ? 'Edit Penerimaan Material' : 'Catat Penerimaan Material Baru'}
                                </h5>
                                <button type="button" className="btn-close" onClick={handleCloseModal}></button>
                            </div>
                            <form onSubmit={handleSubmit}>
                                <div className="modal-body p-4">
                                    {formError && (
                                        <div className="alert alert-danger py-2 mb-3 small">
                                            {formError}
                                        </div>
                                    )}
                                    {editingItem?.storing && (
                                        <div className="alert alert-info py-2 mb-3 small">
                                            Stok lot sudah dibuat. Qty, spesifikasi, heat, dan lokasi tidak dapat diubah dari form ini;
                                            gunakan transfer atau koreksi stok.
                                        </div>
                                    )}

                                    <div className="row g-3">
                                        <div className="col-12 col-md-4">
                                            <label className="form-label small fw-semibold text-secondary">Tanggal Tiba</label>
                                            <input
                                                type="date"
                                                className="form-control"
                                                required
                                                value={form.arrival_date}
                                                onChange={(e) => setForm({ ...form, arrival_date: e.target.value })}
                                            />
                                        </div>
                                        <div className="col-12 col-md-4">
                                            <label className="form-label small fw-semibold text-secondary">No. Paket / Surat Jalan (Package No)</label>
                                            <input
                                                className="form-control font-monospace"
                                                required
                                                placeholder="SJ-XXXX-001"
                                                value={form.shipment_no}
                                                onChange={(e) => setForm({ ...form, shipment_no: e.target.value })}
                                            />
                                        </div>
                                        <div className="col-12 col-md-4">
                                            <label className="form-label small fw-semibold text-secondary">Line No / Item Line</label>
                                            <PcmSelect
                                                value={form.line_no}
                                                onChange={(e) => setForm({ ...form, line_no: e.target.value })}
                                                emptyText="Line belum terdaftar di Line Service project ini"
                                            >
                                                <option value="">-- Tanpa line --</option>
                                                {withCurrent(lineNumbers.map((line) => line.code), form.line_no).map((code) => (
                                                    <option key={code} value={code}>
                                                        {lineNumbers.find((line) => line.code === code)?.name || code}
                                                    </option>
                                                ))}
                                            </PcmSelect>
                                        </div>

                                        <div className="col-12 col-md-4">
                                            <label className="form-label small fw-semibold text-secondary">Nomor PO Proyek</label>
                                            <input
                                                type="text"
                                                className="form-control"
                                                required
                                                placeholder="PO-2428-MAT-XXX"
                                                value={form.po_no}
                                                onChange={(e) => setForm({ ...form, po_no: e.target.value })}
                                            />
                                        </div>
                                        <div className="col-12 col-md-4">
                                            <label className="form-label small fw-semibold text-secondary">Vendor / Supplier</label>
                                            <PcmSelect
                                                required
                                                value={form.vendor}
                                                onChange={(e) => setForm({ ...form, vendor: e.target.value })}
                                            >
                                                <option value="">Pilih Vendor</option>
                                                {withCurrent(masters.vendors.map((vendor) => vendor.name), form.vendor).map((name) => (
                                                    <option key={name} value={name}>{name}</option>
                                                ))}
                                            </PcmSelect>
                                            {/* Nama vendor disimpan sebagai snapshot pada transaksi. */}
                                            {masters.vendors.length === 0 && (
                                                <div className="form-text text-danger">Belum ada vendor di master. Tambahkan lewat Admin &gt; Master Parameter.</div>
                                            )}
                                        </div>
                                        <div className="col-12 col-md-4">
                                            <label className="form-label small fw-semibold text-secondary">Kategori Material</label>
                                            <PcmSelect
                                                value={form.category}
                                                onChange={(e) => setForm({ ...form, category: e.target.value })}
                                            >
                                                {categories.map((category) => <option key={category.code} value={category.name}>{category.name}</option>)}
                                            </PcmSelect>
                                        </div>

                                        <div className="col-12">
                                            <label className="form-label small fw-semibold text-secondary">Kode Standar Material</label>
                                            <PcmSelect
                                                
                                                value={form.material_standard_id}
                                                onChange={(e) => handleStandardChange(e.target.value)}
                                                disabled={Boolean(editingItem?.storing)}
                                            >
                                                <option value="">Tanpa kode standar (cocokkan via teks)</option>
                                                {standards.map((standard) => (
                                                    <option key={standard.id} value={standard.id}>
                                                        {standard.code} — {standard.specification} ({standard.category})
                                                    </option>
                                                ))}
                                            </PcmSelect>
                                            <div className="form-text">
                                                Pilih kode dari katalog Engineering agar receiving ini ikut terhitung di dashboard kebutuhan material.
                                            </div>
                                        </div>

                                        <div className="col-12 col-md-6">
                                            <label className="form-label small fw-semibold text-secondary">Nama Item Material</label>
                                            <input
                                                type="text"
                                                className="form-control"
                                                required
                                                placeholder="Contoh: Pipe Seamless CS 4"
                                                value={form.item_name}
                                                onChange={(e) => setForm({ ...form, item_name: e.target.value })}
                                            />
                                        </div>

                                        <div className="col-12 col-md-6">
                                            <label className="form-label small fw-semibold text-secondary">Deskripsi Lengkap Item</label>
                                            <input
                                                type="text"
                                                className="form-control"
                                                required
                                                placeholder="Spesifikasi detil, tipe end (BE/BW/RF/NPT), dll"
                                                value={form.description}
                                                onChange={(e) => setForm({ ...form, description: e.target.value })}
                                            />
                                        </div>

                                        <div className="col-12 col-md-4">
                                            <label className="form-label small fw-semibold text-secondary">Spesifikasi Material (ASTM)</label>
                                            <input
                                                type="text"
                                                className="form-control"
                                                required
                                                placeholder="ASTM A106 Gr. B / A234 WPB"
                                                value={form.specification}
                                                onChange={(e) => setForm({ ...form, specification: e.target.value })}
                                            />
                                        </div>
                                        <div className="col-12 col-md-4">
                                            <label className="form-label small fw-semibold text-secondary">Ukuran Nominal (NPS)</label>
                                            {/* allowCustom: ukuran reducer/branch (mis. 4" x 2") belum ada di master Pipe Schedule. */}
                                            <SearchSelect
                                                required
                                                allowCustom
                                                value={form.size}
                                                onChange={(val) => setForm({ ...form, size: val })}
                                                options={withCurrent(masters.sizes, form.size)}
                                                placeholder='Pilih NPS (4", 2", 1/2")'
                                                ariaLabel="Ukuran Nominal (NPS)"
                                            />
                                        </div>
                                        <div className="col-12 col-md-4">
                                            <label className="form-label small fw-semibold text-secondary">Rating / Schedule</label>
                                            <SearchSelect
                                                allowCustom
                                                value={form.schedule_rating}
                                                onChange={(val) => setForm({ ...form, schedule_rating: val })}
                                                options={withCurrent(masters.schedules, form.schedule_rating)}
                                                placeholder="Pilih Sch 40, Sch 80, 150#"
                                                ariaLabel="Rating / Schedule"
                                            />
                                        </div>

                                        <div className="col-12 col-md-6">
                                            <label className="form-label small fw-semibold text-secondary">Nomor Heat (Heat No)</label>
                                            <input
                                                type="text"
                                                className="form-control font-monospace"
                                                required
                                                placeholder="HT-XXXXXX"
                                                value={form.heat_no}
                                                onChange={(e) => setForm({ ...form, heat_no: e.target.value })}
                                            />
                                        </div>
                                        <div className="col-12 col-md-6">
                                            <label className="form-label small fw-semibold text-secondary">Nomor Sertifikat Pabrik (MTC No)</label>
                                            <input
                                                type="text"
                                                className="form-control font-monospace"
                                                placeholder="MTC-XXXX-XXX"
                                                value={form.mtc_no}
                                                onChange={(e) => setForm({ ...form, mtc_no: e.target.value })}
                                            />
                                        </div>

                                        <div className="col-12 col-md-6">
                                            <label className="form-label small fw-semibold text-secondary">Kuantitas Masuk</label>
                                            <input
                                                className="form-control"
                                                required
                                                {...integerInputProps(form.qty, (qty) => setForm({ ...form, qty }), 1)}
                                            />
                                            <div className="form-text">Bilangan bulat, minimal 1.</div>
                                        </div>
                                        <div className="col-12 col-md-6">
                                            <label className="form-label small fw-semibold text-secondary">Satuan</label>
                                            <PcmSelect
                                                value={form.unit}
                                                onChange={(e) => setForm({ ...form, unit: e.target.value })}
                                            >
                                                {units.map((unit) => <option key={unit.id} value={unit.code}>{unit.name}</option>)}
                                            </PcmSelect>
                                        </div>

                                        <div className="col-12 col-md-4">
                                            <label className="form-label small fw-semibold text-secondary">Lokasi Simpan</label>
                                            <PcmSelect
                                                required
                                                value={form.storage_site}
                                                onChange={(e) => handleSiteChange(e.target.value)}
                                            >
                                                <option value="">Pilih Lokasi Simpan</option>
                                                {masters.storageSites.map((site) => (
                                                    <option key={site.code} value={site.code}>{site.name}</option>
                                                ))}
                                            </PcmSelect>
                                        </div>
                                        <div className="col-12 col-md-4">
                                            <label className="form-label small fw-semibold text-secondary">Jenis Penyimpanan</label>
                                            <PcmSelect
                                                
                                                value={form.storage_type}
                                                onChange={(e) => setForm({ ...form, storage_type: e.target.value })}
                                            >
                                                <option value="OPEN_YARD">Open Yard (Luar Ruangan)</option>
                                                <option value="WAREHOUSE">Warehouse (Dalam Ruangan)</option>
                                            </PcmSelect>
                                        </div>
                                        <div className="col-12 col-md-4">
                                            <label className="form-label small fw-semibold text-secondary">Area Simpan</label>
                                            <PcmSelect
                                                required
                                                value={form.storage_location}
                                                onChange={(e) => setForm({ ...form, storage_location: e.target.value })}
                                                disabled={!form.storage_site}
                                                emptyText="Belum ada area simpan untuk lokasi ini"
                                            >
                                                <option value="">{form.storage_site ? 'Pilih Area Simpan' : 'Pilih Lokasi Simpan dulu'}</option>
                                                {withCurrent(siteAreas.map((area) => area.name), form.storage_location).map((name) => (
                                                    <option key={name} value={name}>{name}</option>
                                                ))}
                                            </PcmSelect>
                                        </div>
                                        <div className="col-12 col-md-6">
                                            <label className="form-label small fw-semibold text-secondary">Lokasi Pengerjaan</label>
                                            <PcmSelect
                                                value={form.work_location}
                                                onChange={(e) => setForm({ ...form, work_location: e.target.value })}
                                            >
                                                <option value="">-- Belum ditentukan --</option>
                                                {withCurrent(masters.plantAreas.map((area) => area.name), form.work_location).map((name) => (
                                                    <option key={name} value={name}>{name}</option>
                                                ))}
                                            </PcmSelect>
                                        </div>
                                        <div className="col-12 col-md-6">
                                            <label className="form-label small fw-semibold text-secondary">Packing Type</label>
                                            <PcmSelect
                                                value={form.packing_type}
                                                onChange={(e) => setForm({ ...form, packing_type: e.target.value })}
                                            >
                                                <option value="">-- Pilih packing --</option>
                                                {withCurrent(masters.packingTypes.map((packing) => packing.name), form.packing_type).map((name) => (
                                                    <option key={name} value={name}>{name}</option>
                                                ))}
                                            </PcmSelect>
                                        </div>

                                        <div className="col-12">
                                            <label className="form-label small fw-semibold text-secondary">Catatan / Remarks</label>
                                            <textarea
                                                className="form-control"
                                                rows="2"
                                                placeholder="Kondisi bevel, kemasan, proteksi, dll"
                                                value={form.remarks}
                                                onChange={(e) => setForm({ ...form, remarks: e.target.value })}
                                            ></textarea>
                                        </div>
                                    </div>
                                </div>
                                <div className="modal-footer border-top bg-light px-4 py-3">
                                    <button type="button" className="btn btn-outline-secondary" onClick={handleCloseModal}>
                                        Batal
                                    </button>
                                    <button
                                        type="submit"
                                        className="btn btn-primary px-4"
                                        disabled={formLoading}
                                        style={{ backgroundColor: '#1d4ed8', borderColor: '#1d4ed8' }}
                                    >
                                        {formLoading ? 'Menyimpan...' : 'Simpan Data Penerimaan'}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                </div>
            )}

            <MaterialDocumentsModal
                open={Boolean(documentSubject)}
                subjectType="receiving"
                subject={documentSubject}
                canEdit={canEdit}
                onClose={() => setDocumentSubject(null)}
                onChanged={loadData}
            />

            <MaterialReportModal
                open={reportOpen}
                reportType="receiving"
                initialFilters={{
                    project_id: activeProjectId,
                    search,
                    status: filterStatus,
                }}
                onClose={() => setReportOpen(false)}
            />
        </div>
    );
}
