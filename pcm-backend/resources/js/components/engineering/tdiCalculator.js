import { naturalCompare, parseInch } from './materialCascade';

/**
 * Mirror aturan App\Services\TdiCalculator untuk tampilan estimasi TDI per spec/material
 * di UI Engineering (tanpa double-counting ke welding_maps.dia_inch).
 */

export const parseSizes = (size) => {
    const text = String(size || '').trim();
    if (!text) return [];
    return text
        .split(/\s*[x×]\s*/i)
        .map((part) => parseInch(part))
        .filter((n) => Number.isFinite(n) && n > 0);
};

export const sizeSortValue = (size) => {
    const sizes = parseSizes(size);
    return sizes.length ? Math.max(...sizes) : 0;
};

export const TDI_RULES_REFERENCE = [
    { category: 'Pipe', formula: 'Per joint las', note: 'Panjang pipa tidak menambah DI las; setiap BW/SW = 1 × NPS.' },
    { category: 'Elbow Long Radius / Short Radius', formula: '2 × NPS', note: '2 ujung las (contoh: 4" = 8 DI).' },
    { category: 'Reducer Concentric / Eccentric', formula: 'Large + Small', note: '2 ujung beda ukuran (contoh: 6"×4" = 10 DI).' },
    { category: 'Tee (Equal)', formula: '3 × NPS', note: '3 ujung las sama besar (contoh: 6" = 18 DI).' },
    { category: 'Tee Reducer', formula: '(2 × Run) + Branch', note: '2 ujung run + 1 ujung branch (contoh: 6"×4" = 16 DI).' },
    { category: 'Flange (WN / SO / SW)', formula: '1 × NPS', note: '1 ujung las; sisi baut/gasket = 0 DI.' },
    { category: 'Valve (BW / SW)', formula: '2 × NPS', note: 'Hanya jika ujung dilas (butt/socket weld).' },
    { category: 'Valve (RF Flanged)', formula: '0 DI las', note: 'DI las sudah dihitung pada 2 flange pasangannya.' },
    { category: 'Weldolet / Branch-olet', formula: '1 × Branch NPS', note: '1 sambungan branch (ambil ukuran terkecil jika ditulis A×B).' },
    { category: 'Fitting (Cap / Stub End / Coupling)', formula: '1× / 2× NPS', note: 'Cap/Stub End = 1×; Coupling/Union BW/SW = 2×.' },
    { category: 'Gasket / Fastener / Consumable', formula: '0 DI', note: 'Non-welded / material habis pakai.' },
];

export const getTdiRule = (category, componentType, schedule) => {
    const text = `${category || ''} ${componentType || ''}`.toLowerCase().trim();
    const sch = String(schedule || '').toLowerCase().trim();

    if (!text) return { key: 'unknown', label: 'Belum diketahui', formula: 'Periksa kategori', weldedEnds: 0, isNonWelded: false };
    if (/\b(gasket|fastener|bolt|nut|stud|washer|consumable|electrode|wire|rod)\b/.test(text)) {
        return { key: 'non_welded', label: 'Non-welded / Habis Pakai', formula: '0 DI', weldedEnds: 0, isNonWelded: true };
    }
    if (text.includes('pipe') || text.includes('pipa')) {
        return { key: 'pipe', label: 'Pipe', formula: 'Per joint las', weldedEnds: 0, isNonWelded: false };
    }
    if (text.includes('tee reducer') || text.includes('reducing tee') || text.includes('teered')) {
        return { key: 'tee_reducer', label: 'Tee Reducer', formula: '(2 × Run) + Branch', weldedEnds: 3, isNonWelded: false };
    }
    if (text.includes('tee')) {
        return { key: 'tee', label: 'Tee (Equal)', formula: '3 × NPS', weldedEnds: 3, isNonWelded: false };
    }
    if (text.includes('reducer')) {
        return { key: 'reducer', label: 'Reducer (Conc / Ecc)', formula: 'Large + Small', weldedEnds: 2, isNonWelded: false };
    }
    if (text.includes('elbow') || text.includes('bend')) {
        return { key: 'elbow', label: 'Elbow (LR / SR)', formula: '2 × NPS', weldedEnds: 2, isNonWelded: false };
    }
    if (text.includes('flange') && !text.includes('valve')) {
        return { key: 'flange', label: 'Flange (WN / SO / SW)', formula: '1 × NPS', weldedEnds: 1, isNonWelded: false };
    }
    if (text.includes('valve')) {
        const isWelded = /\b(bw|sw|butt\s*weld|socket\s*weld|welded)\b/.test(`${sch} ${text}`);
        const isFlanged = /\b(flanged|rf|ff|rtj)\b/.test(`${sch} ${text}`);
        if (isWelded && !isFlanged) {
            return { key: 'valve_welded', label: 'Valve (BW / SW)', formula: '2 × NPS', weldedEnds: 2, isNonWelded: false };
        }
        return { key: 'valve_flanged', label: 'Valve (Flanged)', formula: '0 DI (pada flange)', weldedEnds: 0, isNonWelded: true };
    }
    if (/\b(weldolet|sockolet|threadolet|elbolet|olet|branch\s*olet)\b/.test(text)) {
        return { key: 'weldolet', label: 'Weldolet / Branch-olet', formula: '1 × Branch NPS', weldedEnds: 1, isNonWelded: false };
    }
    if (/\b(coupling|union)\b/.test(text)) {
        return { key: 'fitting_coupling', label: 'Coupling / Union', formula: '2 × NPS', weldedEnds: 2, isNonWelded: false };
    }
    if (/\b(cap|stub\s*end)\b/.test(text)) {
        return { key: 'fitting_cap', label: 'Cap / Stub End', formula: '1 × NPS', weldedEnds: 1, isNonWelded: false };
    }
    if (text.includes('fitting')) {
        return { key: 'fitting', label: 'Fitting (umum)', formula: '1 × NPS (cek tipe)', weldedEnds: 1, isNonWelded: false };
    }
    return { key: 'unknown', label: 'Lainnya', formula: 'Periksa jenis ujung las', weldedEnds: 0, isNonWelded: false };
};

export const calculateMaterialTdi = (item) => {
    const rule = getTdiRule(item?.category, item?.component_type || item?.description, item?.schedule || item?.rating_sch);
    const sizes = parseSizes(item?.size);
    let unitDi = 0;
    if (sizes.length > 0) {
        const max = Math.max(...sizes);
        const min = Math.min(...sizes);
        switch (rule.key) {
            case 'elbow': unitDi = 2 * max; break;
            case 'reducer': unitDi = sizes.length >= 2 ? max + min : 2 * max; break;
            case 'tee': unitDi = 3 * max; break;
            case 'tee_reducer': unitDi = sizes.length >= 2 ? (2 * max) + min : 3 * max; break;
            case 'flange':
            case 'fitting_cap':
            case 'fitting': unitDi = max; break;
            case 'valve_welded':
            case 'fitting_coupling': unitDi = 2 * max; break;
            case 'weldolet': unitDi = sizes.length >= 2 ? min : max; break;
            default: unitDi = 0;
        }
    }
    const rawQty = Number(item?.qty);
    const qty = Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 0;
    const totalDi = Math.round(unitDi * qty * 100) / 100;

    return {
        ...rule,
        unitDi: Math.round(unitDi * 100) / 100,
        qty,
        totalDi,
    };
};

/**
 * Ekstrak daftar ukuran NPS unik dari mat_a_size dan mat_b_size untuk dropdown Ukuran Joint (NPS).
 */
export const extractJointNpsOptions = (row = {}) => {
    const rawA = String(row.mat_a_size || '').trim();
    const rawB = String(row.mat_b_size || '').trim();
    const sources = (rawA || rawB) ? [rawA, rawB] : [String(row.size || '').trim()];

    const seen = new Set();
    const options = [];
    sources.forEach((src) => {
        if (!src) return;
        src.split(/\s*[x×]\s*/i).forEach((part) => {
            const token = part.trim();
            const inch = parseInch(token);
            if (!Number.isFinite(inch) || inch <= 0) return;
            const key = inch.toFixed(4);
            if (seen.has(key)) return;
            seen.add(key);
            const normalized = token.replace(/[”″]/g, '"').trim();
            options.push(normalized.endsWith('"') ? normalized : `${normalized}"`);
        });
    });

    return options;
};

/**
 * True jika salah satu material memiliki 2+ ukuran (mis. Tee Reducer 6"x3", Reducer, Weldolet)
 * atau ukuran Material A dan Material B berbeda, sehingga Engineer wajib memilih Ukuran Joint secara manual.
 */
export const needsManualJointSize = (row = {}) => {
    const sizesA = parseSizes(row.mat_a_size);
    const sizesB = parseSizes(row.mat_b_size);
    if (sizesA.length >= 2 || sizesB.length >= 2) return true;
    if (sizesA.length === 1 && sizesB.length === 1 && Math.abs(sizesA[0] - sizesB[0]) > 0.0001) return true;
    return false;
};

/**
 * Hitung Dia-Inch untuk satu baris joint pada Welding Map (mirror TdiCalculator::calculateJointDiaInch).
 * Jika row.joint_size dipilih, gunakan 1 × NPS tersebut. Saat item punya 2+ ukuran dan belum dipilih, return 0.
 */
export const calculateJointDiaInch = (row = {}) => {
    const explicit = parseInch(row.joint_size);
    if (Number.isFinite(explicit) && explicit > 0) {
        return Math.round(explicit * 100) / 100;
    }
    if (needsManualJointSize(row)) {
        return 0;
    }

    const sizesA = parseSizes(row.mat_a_size);
    const sizesB = parseSizes(row.mat_b_size);
    const pool = sizesA.length || sizesB.length ? [...sizesA, ...sizesB] : parseSizes(row.size);
    if (!pool.length) return 0;

    const max = Math.max(...pool);
    const min = Math.min(...pool);
    const distinctDifferent = Math.abs(max - min) > 0.0001;

    const textA = `${row.mat_a_category || ''} ${row.mat_a_item || ''}`.toLowerCase().trim();
    const textB = `${row.mat_b_category || ''} ${row.mat_b_item || ''}`.toLowerCase().trim();
    const combinedText = `${textA} ${textB}`.trim();

    if (/\b(weldolet|sockolet|threadolet|elbolet|olet|branch\s*olet)\b/.test(combinedText)) {
        return Math.round((distinctDifferent ? min : max) * 100) / 100;
    }

    if (sizesA.length && sizesB.length) {
        const common = sizesA.filter((sa) => sizesB.some((sb) => Math.abs(sa - sb) <= 0.0001));
        if (common.length) {
            return Math.round(Math.max(...common) * 100) / 100;
        }
        const isMultiA = /\b(reducer|tee)\b/.test(textA);
        const isMultiB = /\b(reducer|tee)\b/.test(textB);
        if (isMultiA !== isMultiB) {
            return Math.round(Math.max(...(isMultiA ? sizesB : sizesA)) * 100) / 100;
        }
    }

    return Math.round(max * 100) / 100;
};

/**
 * Ringkas Total DI aktual per Isometric dibagi per ukuran (urut numerik inci).
 */
export const summarizeDiByDrawingAndSize = (maps = []) => {
    const groups = new Map();
    maps.forEach((m) => {
        const key = m.drawing_id ? `id:${m.drawing_id}` : `legacy:${m.iso_drawing_no || ''}|${m.sheet || ''}`;
        if (!groups.has(key)) {
            groups.set(key, {
                key,
                drawing_id: m.drawing_id || null,
                iso_drawing_no: m.iso_drawing_no || '-',
                sheet: m.sheet || '-',
                line_no: m.line_no || '-',
                total_joints: 0,
                total_di: 0,
                sizeMap: new Map(),
            });
        }
        const g = groups.get(key);
        const sizeLabel = String(m.size || '').trim() || '-';
        const di = Number(m.dia_inch || 0);
        g.total_joints += 1;
        g.total_di += di;
        if (!g.sizeMap.has(sizeLabel)) {
            g.sizeMap.set(sizeLabel, { size: sizeLabel, inch: sizeSortValue(sizeLabel), joints: 0, total_di: 0 });
        }
        const s = g.sizeMap.get(sizeLabel);
        s.joints += 1;
        s.total_di += di;
    });

    return Array.from(groups.values())
        .map((g) => ({
            key: g.key,
            drawing_id: g.drawing_id,
            iso_drawing_no: g.iso_drawing_no,
            sheet: g.sheet,
            line_no: g.line_no,
            total_joints: g.total_joints,
            total_di: Math.round(g.total_di * 100) / 100,
            sizes: Array.from(g.sizeMap.values())
                .map((s) => ({ ...s, total_di: Math.round(s.total_di * 100) / 100 }))
                .sort((a, b) => (a.inch - b.inch) || naturalCompare(a.size, b.size)),
        }))
        .sort((a, b) => naturalCompare(a.iso_drawing_no, b.iso_drawing_no) || naturalCompare(a.sheet, b.sheet));
};
