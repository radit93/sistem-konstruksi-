import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../api';
import { PcmSelect } from '../SearchSelect';

const PRESSURE_UNITS = ['bar', 'psi', 'kPa', 'MPa', 'kg/cm²'];
const TEMPERATURE_UNITS = ['°C', '°F', 'K'];

function parseValUnit(str, defaultUnit) {
    if (!str) return { val: '', unit: defaultUnit };
    const parts = String(str).trim().split(/\s+/);
    if (parts.length >= 2) {
        return { val: parts[0], unit: parts.slice(1).join(' ') };
    }
    return { val: parts[0], unit: defaultUnit };
}

function composeVal(val, unit) {
    const clean = String(val ?? '').trim().replace(',', '.');
    return clean ? `${clean} ${unit}` : '';
}

function QtyField({ id, label, placeholder, value, unit, units, onValue, onUnit }) {
    const options = units.includes(unit) ? units : [unit, ...units].filter(Boolean);

    return (
        <div>
            <label className="form-label small fw-bold" htmlFor={id}>{label}</label>
            <div className="input-group input-group-sm pcm-qty">
                <input
                    id={id}
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min="0"
                    className="form-control form-control-sm"
                    placeholder={placeholder}
                    value={value}
                    onChange={(e) => onValue(e.target.value)}
                />
                <PcmSelect
                    value={unit}
                    onChange={(e) => onUnit(e.target.value)}
                    aria-label={`Satuan ${label}`}
                >
                    {options.map((u) => (
                        <option key={u} value={u}>{u}</option>
                    ))}
                </PcmSelect>
            </div>
        </div>
    );
}

function buildInitialForm(editingItem, projectId, initialLineNo) {
    if (editingItem) {
        const dp = parseValUnit(editingItem.design_press, 'bar');
        const dt = parseValUnit(editingItem.design_temp, '°C');
        const op = parseValUnit(editingItem.operating_press, 'bar');
        const ot = parseValUnit(editingItem.operating_temp, '°C');
        const tp = parseValUnit(editingItem.test_press, 'bar');

        return {
            line_no: editingItem.line_no || '',
            service_name: editingItem.service_name || '',
            fluid_code: editingItem.fluid_code || '',
            piping_class: editingItem.piping_class || '',
            design_press_val: dp.val,
            design_press_unit: dp.unit || 'bar',
            design_temp_val: dt.val,
            design_temp_unit: dt.unit || '°C',
            operating_press_val: op.val,
            operating_press_unit: op.unit || 'bar',
            operating_temp_val: ot.val,
            operating_temp_unit: ot.unit || '°C',
            test_press_val: tp.val,
            test_press_unit: tp.unit || 'bar',
            test_medium: editingItem.test_medium || 'Hydrostatic (Water)',
            insulation: editingItem.insulation || '',
            project_id: editingItem.project_id || projectId || '',
        };
    }

    return {
        line_no: initialLineNo ? String(initialLineNo).toUpperCase().trim() : '',
        service_name: '',
        fluid_code: '',
        piping_class: '',
        design_press_val: '',
        design_press_unit: 'bar',
        design_temp_val: '',
        design_temp_unit: '°C',
        operating_press_val: '',
        operating_press_unit: 'bar',
        operating_temp_val: '',
        operating_temp_unit: '°C',
        test_press_val: '',
        test_press_unit: 'bar',
        test_medium: 'Hydrostatic (Water)',
        insulation: '',
        project_id: projectId || '',
    };
}

/**
 * Popup Tambah / Ubah Line Service yang dipakai bersama oleh halaman Line Service
 * dan tombol + Baru pada modal Tambah / Edit Isometric Drawing.
 */
export function LineServiceFormModal({
    show,
    editingItem = null,
    projectId = '',
    initialLineNo = '',
    onSaved,
    onClose,
}) {
    const [form, setForm] = useState(() => buildInitialForm(editingItem, projectId, initialLineNo));
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        if (!show) return;
        setError('');
        setForm(buildInitialForm(editingItem, projectId, initialLineNo));
    }, [show, editingItem, projectId, initialLineNo]);

    if (!show) return null;

    const handleSave = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        setError('');
        if (!form.line_no.trim() || !form.service_name.trim()) {
            setError('Nomor line dan nama service wajib diisi.');
            return;
        }

        const payload = {
            project_id: form.project_id || null,
            line_no: form.line_no.toUpperCase().trim(),
            service_name: form.service_name.trim(),
            fluid_code: form.fluid_code ? form.fluid_code.toUpperCase().trim() : '',
            piping_class: form.piping_class ? form.piping_class.toUpperCase().trim() : '',
            design_press: composeVal(form.design_press_val, form.design_press_unit),
            design_temp: composeVal(form.design_temp_val, form.design_temp_unit),
            operating_press: composeVal(form.operating_press_val, form.operating_press_unit),
            operating_temp: composeVal(form.operating_temp_val, form.operating_temp_unit),
            test_press: composeVal(form.test_press_val, form.test_press_unit),
            test_medium: form.test_medium,
            insulation: form.insulation,
        };

        setSaving(true);
        try {
            const saved = editingItem
                ? await api.put(`/line-services/${editingItem.id}`, payload)
                : await api.post('/line-services', payload);
            onSaved?.(saved, !editingItem);
            onClose?.();
        } catch (err) {
            setError(err.message || 'Gagal menyimpan Line Service.');
        } finally {
            setSaving(false);
        }
    };

    return createPortal(
        <div
            className="modal fade show d-block pcm-modal"
            style={{ zIndex: 1090 }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="ls-modal-title"
            onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) onClose?.(); }}
        >
            <div className="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable">
                <form className="modal-content border-0 shadow" onSubmit={handleSave}>
                    <div className="modal-header">
                        <h5 id="ls-modal-title" className="modal-title fw-bold">
                            {editingItem ? 'Ubah Line Service' : 'Tambah Line Service'}
                        </h5>
                        <button type="button" className="btn-close" aria-label="Tutup" onClick={onClose} disabled={saving}></button>
                    </div>
                    <div className="modal-body">
                        {error && (
                            <div className="alert alert-danger py-2 small mb-3" role="alert">{error}</div>
                        )}
                        <div className="pcm-form-section">
                            <span className="pcm-form-section__title">Line Identification (Standard Line Service)</span>
                            <div className="row g-3">
                                <div className="col-12 col-md-6">
                                    <label className="form-label small fw-bold" htmlFor="ls-line-no">Line Number *</label>
                                    <input
                                        id="ls-line-no"
                                        type="text"
                                        className="form-control form-control-sm pcm-code text-uppercase"
                                        placeholder="Isi Nomor Line"
                                        value={form.line_no}
                                        onChange={(e) => setForm({ ...form, line_no: e.target.value.toUpperCase() })}
                                        required
                                    />
                                </div>
                                <div className="col-12 col-md-6">
                                    <label className="form-label small fw-bold" htmlFor="ls-service">Service Name *</label>
                                    <input
                                        id="ls-service"
                                        type="text"
                                        className="form-control form-control-sm"
                                        placeholder="Isi Nama Service"
                                        value={form.service_name}
                                        onChange={(e) => setForm({ ...form, service_name: e.target.value })}
                                        required
                                    />
                                </div>
                                <div className="col-12 col-md-4">
                                    <label className="form-label small fw-bold" htmlFor="ls-fluid">Fluid Code</label>
                                    <input
                                        id="ls-fluid"
                                        type="text"
                                        className="form-control form-control-sm pcm-code text-uppercase"
                                        placeholder="Isi Kode Fluida"
                                        value={form.fluid_code}
                                        onChange={(e) => setForm({ ...form, fluid_code: e.target.value.toUpperCase() })}
                                    />
                                </div>
                                <div className="col-12 col-md-4">
                                    <label className="form-label small fw-bold" htmlFor="ls-piping-class">Piping Class</label>
                                    <input
                                        id="ls-piping-class"
                                        type="text"
                                        className="form-control form-control-sm pcm-code text-uppercase"
                                        placeholder="Isi Piping Class"
                                        value={form.piping_class}
                                        onChange={(e) => setForm({ ...form, piping_class: e.target.value.toUpperCase() })}
                                    />
                                </div>
                                <div className="col-12 col-md-4">
                                    <label className="form-label small fw-bold" htmlFor="ls-insulation">Insulation</label>
                                    <input
                                        id="ls-insulation"
                                        type="text"
                                        className="form-control form-control-sm"
                                        placeholder="Isi Jenis Insulasi"
                                        value={form.insulation}
                                        onChange={(e) => setForm({ ...form, insulation: e.target.value })}
                                    />
                                </div>
                            </div>
                        </div>

                        <div className="pcm-form-section">
                            <span className="pcm-form-section__title">Parameter Desain &amp; Operasi</span>
                            <div className="row g-3">
                                <div className="col-12 col-md-6">
                                    <QtyField
                                        id="ls-design-press"
                                        label="Design Pressure"
                                        placeholder="Isi Tekanan Desain"
                                        value={form.design_press_val}
                                        unit={form.design_press_unit}
                                        units={PRESSURE_UNITS}
                                        onValue={(v) => setForm({ ...form, design_press_val: v })}
                                        onUnit={(u) => setForm({ ...form, design_press_unit: u })}
                                    />
                                </div>
                                <div className="col-12 col-md-6">
                                    <QtyField
                                        id="ls-design-temp"
                                        label="Design Temperature"
                                        placeholder="Isi Suhu Desain"
                                        value={form.design_temp_val}
                                        unit={form.design_temp_unit}
                                        units={TEMPERATURE_UNITS}
                                        onValue={(v) => setForm({ ...form, design_temp_val: v })}
                                        onUnit={(u) => setForm({ ...form, design_temp_unit: u })}
                                    />
                                </div>
                                <div className="col-12 col-md-6">
                                    <QtyField
                                        id="ls-operating-press"
                                        label="Operating Pressure"
                                        placeholder="Isi Tekanan Operasi"
                                        value={form.operating_press_val}
                                        unit={form.operating_press_unit}
                                        units={PRESSURE_UNITS}
                                        onValue={(v) => setForm({ ...form, operating_press_val: v })}
                                        onUnit={(u) => setForm({ ...form, operating_press_unit: u })}
                                    />
                                </div>
                                <div className="col-12 col-md-6">
                                    <QtyField
                                        id="ls-operating-temp"
                                        label="Operating Temperature"
                                        placeholder="Isi Suhu Operasi"
                                        value={form.operating_temp_val}
                                        unit={form.operating_temp_unit}
                                        units={TEMPERATURE_UNITS}
                                        onValue={(v) => setForm({ ...form, operating_temp_val: v })}
                                        onUnit={(u) => setForm({ ...form, operating_temp_unit: u })}
                                    />
                                </div>
                            </div>
                        </div>

                        <div className="pcm-form-section">
                            <span className="pcm-form-section__title">Testing &amp; Inspection</span>
                            <div className="row g-3">
                                <div className="col-12 col-md-6">
                                    <QtyField
                                        id="ls-test-press"
                                        label="Test Pressure"
                                        placeholder="Isi Tekanan Uji"
                                        value={form.test_press_val}
                                        unit={form.test_press_unit}
                                        units={PRESSURE_UNITS}
                                        onValue={(v) => setForm({ ...form, test_press_val: v })}
                                        onUnit={(u) => setForm({ ...form, test_press_unit: u })}
                                    />
                                </div>
                                <div className="col-12 col-md-6">
                                    <label className="form-label small fw-bold" htmlFor="ls-test-medium">Test Medium</label>
                                    <input
                                        id="ls-test-medium"
                                        type="text"
                                        className="form-control form-control-sm"
                                        placeholder="Isi Media Uji"
                                        value={form.test_medium}
                                        onChange={(e) => setForm({ ...form, test_medium: e.target.value })}
                                    />
                                </div>
                            </div>
                        </div>
                    </div>
                    <div className="modal-footer">
                        <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} disabled={saving}>
                            Batal
                        </button>
                        <button type="submit" className="btn btn-primary btn-sm fw-bold" disabled={saving}>
                            {saving ? 'Menyimpan...' : 'Simpan Line Service'}
                        </button>
                    </div>
                </form>
            </div>
        </div>,
        document.body,
    );
}
