import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { localDate, toDateInput } from '../dates';
import { PcmSelect } from './SearchSelect';

/**
 * Data joint bersama: format spec/size, export CSV Fabrication, dan master
 * (Welder, WPS, Proses Las, Inspector QC, Filler) yang dipakai Fabrication,
 * QA/QC, dan Admin.
 */

/** NPS konsisten dengan master: "4.00" (decimal cast) -> 4", 2.5 -> 2-1/2". */
export const formatNps = (raw) => {
    if (raw === null || raw === undefined || raw === '') return '';
    const inch = Number(raw);
    if (!Number.isFinite(inch)) return String(raw);
    const whole = Math.floor(inch);
    const eighth = Math.round((inch - whole) * 8);
    if (eighth === 0) return `${whole}"`;
    if (eighth === 8) return `${whole + 1}"`;
    const marks = ['', '1/8', '1/4', '3/8', '1/2', '5/8', '3/4', '7/8'];
    return whole > 0 ? `${whole}-${marks[eighth]}"` : `${marks[eighth]}"`;
};

/** Kolom "Spec & Size": kedua spec joint + ukuran NPS format master. */
export const formatJointSpec = (j) => {
    const parts = [];
    if (j.spec_a || j.spec_b) parts.push(j.spec_a || j.spec_b);
    if (j.spec_a && j.spec_b && j.spec_a !== j.spec_b) parts.push(j.spec_b);
    const size = formatNps(j.size_in);
    if (size) parts.push(size);
    return parts.join(' · ');
};

export const repairStatusOf = (joint) => {
    if (!joint?.repair_no) return '';
    return joint.repair_status || 'OPEN';
};

/** Isi CSV unduhan data Fabrication (Shop / Fill / Field Erection). */
export const constructionExportRows = (items, title = 'Data Fabrication') => {
    const header = ['Drawing No', 'Line No', 'Spool No', 'Seq', 'Komponen', 'Spec & Size', 'Welder', 'WPS', 'Tgl Fit-up', 'Tgl Weld', 'Status', 'No. Repair', 'Status Repair', 'Defect', 'Metode Repair', 'Welder Repair', 'Tgl Repair'];
    const body = (items || []).map(j => ([
        j.drawing_no || '', j.line_no || '', j.spool_no || '', j.seq || '',
        `${j.item_a || ''} -> ${j.item_b || ''}`.trim(), formatJointSpec(j),
        j.welder || '', j.wps || '', toDateInput(j.fit_date), toDateInput(j.weld_date), j.status || '',
        j.repair_no || '', j.repair_no ? repairStatusOf(j) : '',
        j.repair_defect || '', j.repair_method || '', j.repair_welder || '', toDateInput(j.repair_date)
    ]));
    const stamp = localDate();
    const lines = [`${title}; diekspor ${stamp}`, header.join(','), ...body.map(row => row.map(cell => `"${String(cell).replaceAll('"', '""')}"`).join(','))];
    return lines.join('\n');
};

export function downloadConstructionCsv(items, filename, title) {
    const csv = constructionExportRows(items, title);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
}

/**
 * Filler material diambil dari master Material Standard kategori Consumable
 * supaya nilainya tidak diketik bebas. Cache modul-level: satu request per
 * sesi browser.
 */
let fillerMaterialCache = null;

/** Dipanggil setelah Filler List QA/QC menambah filler supaya pilihan baru langsung muncul. */
export function clearFillerMaterialCache() {
    fillerMaterialCache = null;
}

export async function loadFillerMaterials() {
    if (fillerMaterialCache) {
        return fillerMaterialCache;
    }

    const data = await api.get('/material-standards');
    fillerMaterialCache = (Array.isArray(data) ? data : [])
        .filter((standard) => String(standard.category || '').toLowerCase() === 'consumable')
        .map((standard) => String(standard.code || '').trim())
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b));

    return fillerMaterialCache;
}

/**
 * Master Parameter untuk kolom joint: welder, WPS, proses las, dan
 * inspector QC. Server menolak nilai di luar master (validateJointMasters),
 * jadi dropdown ini adalah satu-satunya sumber pilihan. Cache modul-level.
 */
export const JOINT_MASTER_CATEGORIES = {
    welder: 'Welder',
    wps: 'WPS',
    welding_process: 'Proses Las',
    qc_inspector: 'Inspector QC'
};

/** Menu tempat master ditambah (Welder/Inspector/WPS List milik QA/QC). */
const MASTER_HOME = {
    welder: 'menu Welder List QA/QC',
    wps: 'menu WPS List QA/QC',
    qc_inspector: 'menu Inspector List QA/QC',
    welding_process: 'Admin > Master Parameter',
};

let jointMasterCache = null;

/** Dipanggil setelah master disimpan supaya pilihan baru langsung muncul. */
export function clearJointMasterCache() {
    jointMasterCache = null;
}

export async function loadJointMasters() {
    if (jointMasterCache) {
        return jointMasterCache;
    }

    const data = await api.get('/system-parameters');
    const rows = Array.isArray(data) ? data : (data?.data || []);
    const grouped = Object.keys(JOINT_MASTER_CATEGORIES).reduce((acc, key) => ({ ...acc, [key]: [] }), {});

    rows
        .filter((row) => grouped[row.category] && row.is_active !== false && row.is_active !== 0)
        .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || String(a.name).localeCompare(String(b.name)))
        .forEach((row) => {
            grouped[row.category].push({
                value: row.name,
                label: row.description ? `${row.name} (${row.description})` : row.name
            });
        });

    jointMasterCache = grouped;
    return grouped;
}

export function useJointMasters() {
    const [masters, setMasters] = useState(null);

    useEffect(() => {
        let alive = true;
        loadJointMasters()
            .then((data) => {
                if (alive) setMasters(data);
            })
            .catch(() => {
                if (alive) setMasters({});
            });
        return () => {
            alive = false;
        };
    }, []);

    return masters;
}

/**
 * Dropdown satu kategori master. Nilai lama yang belum terdaftar tetap
 * tampil sebagai "(data lama)" supaya tidak hilang saat joint disimpan.
 */
export function MasterSelect({ category, label, value, onChange, masters, disabled = false, className = 'mb-0' }) {
    const options = masters?.[category] || [];
    const current = String(value || '');
    const known = options.some((option) => option.value === current);
    const masterName = JOINT_MASTER_CATEGORIES[category] || category;

    return (
        <div className={className}>
            <label className="form-label small fw-semibold">{label}</label>
            <PcmSelect value={current} onChange={onChange} disabled={disabled} ariaLabel={label}>
                <option value="">Pilih {masterName}</option>
                {current && !known && <option value={current}>{current} (data lama, belum di master)</option>}
                {options.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                ))}
            </PcmSelect>
            {masters && options.length === 0 && (
                <small className="pcm-cell-sub">
                    Master {masterName} masih kosong. Tambahkan lewat {MASTER_HOME[category] || 'Admin > Master Parameter'}.
                </small>
            )}
        </div>
    );
}
