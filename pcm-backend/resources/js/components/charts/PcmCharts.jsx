import React, { useState } from 'react';

const fmtNum = (val, decimals = 0) => {
    const num = Number(val) || 0;
    return num.toLocaleString('id-ID', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
    });
};

/**
 * Grafik Donut SVG interaktif memakai token warna --pcm-*.
 * Cocok untuk proporsi status Test Package, Material Inspection, QA/QC, HSE.
 */
export function PcmDonutChart({
    segments = [],
    centerValue = null,
    centerLabel = '',
    size = 172,
    thickness = 24,
    emptyText = 'Belum ada data untuk ditampilkan.',
}) {
    const [hoverIdx, setHoverIdx] = useState(null);
    const total = segments.reduce((sum, s) => sum + Math.max(0, Number(s.value) || 0), 0);

    if (total === 0) {
        return <p className="pcm-cell-sub text-center py-4 mb-0">{emptyText}</p>;
    }

    const r = (size - thickness) / 2;
    const c = 2 * Math.PI * r;
    let offset = 0;

    const arcs = segments
        .filter((s) => (Number(s.value) || 0) > 0)
        .map((s, idx) => {
            const value = Number(s.value) || 0;
            const pct = (value / total) * 100;
            const len = (value / total) * c;
            const arc = { ...s, value, pct, len, offset, idx };
            offset += len;
            return arc;
        });

    const hovered = hoverIdx !== null ? arcs[hoverIdx] : null;

    return (
        <div className="d-flex flex-column flex-sm-row align-items-center gap-3">
            <div className="position-relative flex-shrink-0" style={{ width: size, height: size }}>
                <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} role="img" aria-label={centerLabel || 'Grafik proporsi'}>
                    <circle
                        cx={size / 2}
                        cy={size / 2}
                        r={r}
                        fill="none"
                        stroke="var(--pcm-line-soft)"
                        strokeWidth={thickness}
                    />
                    <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
                        {arcs.map((arc, idx) => (
                            <circle
                                key={arc.label || idx}
                                cx={size / 2}
                                cy={size / 2}
                                r={r}
                                fill="none"
                                stroke={arc.color || 'var(--pcm-primary)'}
                                strokeWidth={hoverIdx === idx ? thickness + 4 : thickness}
                                strokeDasharray={`${arc.len} ${c - arc.len}`}
                                strokeDashoffset={-arc.offset}
                                style={{ transition: 'stroke-width 0.15s ease', cursor: 'pointer' }}
                                onMouseEnter={() => setHoverIdx(idx)}
                                onMouseLeave={() => setHoverIdx(null)}
                            />
                        ))}
                    </g>
                </svg>
                <div
                    className="position-absolute top-50 start-50 translate-middle text-center"
                    style={{ pointerEvents: 'none', width: size - thickness * 2 - 8 }}
                >
                    <div className="fw-bolder text-dark pcm-code" style={{ fontSize: '1.25rem', lineHeight: 1.1 }}>
                        {hovered ? fmtNum(hovered.value) : (centerValue !== null ? centerValue : fmtNum(total))}
                    </div>
                    <div className="pcm-cell-sub text-truncate" style={{ fontSize: '0.7rem' }}>
                        {hovered ? `${hovered.label} (${fmtNum(hovered.pct, 1)}%)` : centerLabel}
                    </div>
                </div>
            </div>

            <div className="flex-grow-1 w-100 d-flex flex-column gap-2" style={{ minWidth: 0 }}>
                {segments.map((seg, idx) => {
                    const val = Math.max(0, Number(seg.value) || 0);
                    const pct = total > 0 ? (val / total) * 100 : 0;
                    const activeIdx = arcs.findIndex((a) => a.label === seg.label);
                    const isHovered = activeIdx !== -1 && hoverIdx === activeIdx;
                    return (
                        <div
                            key={seg.label || idx}
                            className="d-flex align-items-center justify-content-between gap-2 px-2 py-1 rounded"
                            style={{
                                background: isHovered ? 'var(--pcm-primary-soft)' : 'transparent',
                                cursor: activeIdx !== -1 ? 'pointer' : 'default',
                            }}
                            onMouseEnter={() => activeIdx !== -1 && setHoverIdx(activeIdx)}
                            onMouseLeave={() => setHoverIdx(null)}
                        >
                            <div className="d-flex align-items-center gap-2" style={{ minWidth: 0 }}>
                                <span
                                    className="flex-shrink-0"
                                    style={{
                                        width: 10,
                                        height: 10,
                                        borderRadius: 3,
                                        backgroundColor: seg.color || 'var(--pcm-primary)',
                                    }}
                                />
                                <span className="small fw-semibold text-dark text-truncate">{seg.label}</span>
                            </div>
                            <span className="small pcm-code fw-bold text-dark text-nowrap">
                                {fmtNum(val)} <span className="pcm-cell-sub fw-normal">({fmtNum(pct, 0)}%)</span>
                            </span>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

/**
 * Grafik Batang (Vertical / Grouped / Stacked) SVG responsif dengan tooltip hover.
 */
export function PcmBarChart({
    data = [],
    series = [],
    height = 240,
    unit = '',
    decimals = 0,
    stacked = false,
    onBarClick = null,
    emptyText = 'Belum ada data grafik.',
}) {
    const [hoverIdx, setHoverIdx] = useState(null);

    if (!data || data.length === 0) {
        return <p className="pcm-cell-sub text-center py-4 mb-0">{emptyText}</p>;
    }

    const padLeft = 48;
    const padRight = 16;
    const padTop = 18;
    const padBottom = 46;
    const slotW = Math.max(46, Math.min(92, Math.floor(680 / Math.max(1, data.length))));
    const width = Math.max(440, padLeft + padRight + data.length * slotW);
    const plotH = height - padTop - padBottom;

    const maxVal = Math.max(
        1,
        ...data.map((row) => (stacked
            ? series.reduce((sum, s) => sum + Math.max(0, Number(row[s.key]) || 0), 0)
            : Math.max(...series.map((s) => Math.max(0, Number(row[s.key]) || 0)), 0)))
    );
    const ticks = [0, 0.25, 0.5, 0.75, 1];

    const hoveredRow = hoverIdx !== null ? data[hoverIdx] : null;

    return (
        <div className="w-100">
            <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2" style={{ minHeight: 24 }}>
                <div className="d-flex flex-wrap align-items-center gap-3 small">
                    {series.map((s) => (
                        <span key={s.key} className="d-inline-flex align-items-center gap-1.5">
                            <span style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: s.color }} />
                            <span className="fw-semibold text-dark">{s.label}</span>
                        </span>
                    ))}
                </div>
                {hoveredRow && (
                    <div className="small px-2 py-1 rounded border bg-light pcm-code">
                        <strong className="text-dark me-2">{hoveredRow.label}:</strong>
                        {series.map((s, i) => (
                            <span key={s.key} className="me-2">
                                <span style={{ color: s.color }}>{s.label}</span> {fmtNum(hoveredRow[s.key], decimals)}{unit ? ` ${unit}` : ''}{i < series.length - 1 ? ' ·' : ''}
                            </span>
                        ))}
                    </div>
                )}
            </div>

            <div className="w-100 overflow-auto">
                <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', minWidth: Math.min(width, 460), height: 'auto', display: 'block' }}>
                    {ticks.map((t) => {
                        const y = padTop + plotH * (1 - t);
                        return (
                            <g key={t}>
                                <line x1={padLeft} y1={y} x2={width - padRight} y2={y} stroke="var(--pcm-line-soft)" strokeWidth="1" />
                                <text x={padLeft - 8} y={y + 4} textAnchor="end" fontSize="10" fill="var(--pcm-muted)" fontFamily="monospace">
                                    {fmtNum(maxVal * t, decimals)}
                                </text>
                            </g>
                        );
                    })}

                    {data.map((row, idx) => {
                        const x0 = padLeft + idx * slotW;
                        const innerW = Math.max(18, slotW - 14);
                        const startX = x0 + (slotW - innerW) / 2;
                        const isHovered = hoverIdx === idx;
                        let stackY = padTop + plotH;

                        return (
                            <g
                                key={`${row.label}-${idx}`}
                                style={{ cursor: 'pointer' }}
                                onMouseEnter={() => setHoverIdx(idx)}
                                onMouseLeave={() => setHoverIdx(null)}
                                onClick={() => onBarClick?.(row, idx)}
                            >
                                <rect
                                    x={x0 + 2}
                                    y={padTop}
                                    width={slotW - 4}
                                    height={plotH}
                                    rx="4"
                                    fill={isHovered ? 'var(--pcm-primary-soft)' : 'transparent'}
                                />
                                {stacked ? (
                                    series.map((s) => {
                                        const val = Math.max(0, Number(row[s.key]) || 0);
                                        const h = (val / maxVal) * plotH;
                                        stackY -= h;
                                        return h > 0 ? (
                                            <rect
                                                key={s.key}
                                                x={startX + innerW * 0.15}
                                                y={stackY}
                                                width={innerW * 0.7}
                                                height={Math.max(1, h)}
                                                rx="2"
                                                fill={s.color}
                                            />
                                        ) : null;
                                    })
                                ) : (
                                    series.map((s, sIdx) => {
                                        const val = Math.max(0, Number(row[s.key]) || 0);
                                        const barW = Math.max(6, (innerW - (series.length - 1) * 4) / Math.max(1, series.length));
                                        const bx = startX + sIdx * (barW + 4);
                                        const h = (val / maxVal) * plotH;
                                        const by = padTop + plotH - h;
                                        return (
                                            <rect
                                                key={s.key}
                                                x={bx}
                                                y={by}
                                                width={barW}
                                                height={Math.max(val > 0 ? 2 : 0, h)}
                                                rx="3"
                                                fill={s.color}
                                            />
                                        );
                                    })
                                )}
                                <text
                                    x={x0 + slotW / 2}
                                    y={padTop + plotH + 16}
                                    textAnchor="middle"
                                    fontSize="10.5"
                                    fontWeight={isHovered ? '700' : '600'}
                                    fill="var(--pcm-ink)"
                                >
                                    {String(row.label || '').slice(0, 11)}
                                </text>
                                {row.subLabel && (
                                    <text
                                        x={x0 + slotW / 2}
                                        y={padTop + plotH + 30}
                                        textAnchor="middle"
                                        fontSize="9.5"
                                        fill="var(--pcm-muted)"
                                        fontFamily="monospace"
                                    >
                                        {row.subLabel}
                                    </text>
                                )}
                            </g>
                        );
                    })}
                </svg>
            </div>
        </div>
    );
}

/**
 * Grafik Tren Multi-Garis (Line / Area) SVG dengan tooltip hover.
 */
export function PcmTrendChart({
    data = [],
    series = [],
    height = 240,
    unit = '',
    decimals = 0,
    emptyText = 'Belum ada riwayat aktivitas.',
}) {
    const [hoverIdx, setHoverIdx] = useState(null);

    if (!data || data.length === 0) {
        return <p className="pcm-cell-sub text-center py-4 mb-0">{emptyText}</p>;
    }

    const padLeft = 44;
    const padRight = 20;
    const padTop = 18;
    const padBottom = 38;
    const colW = Math.max(36, Math.min(72, Math.floor(680 / Math.max(1, data.length))));
    const width = Math.max(460, padLeft + padRight + data.length * colW);
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const maxVal = Math.max(
        1,
        ...data.flatMap((row) => series.map((s) => Math.max(0, Number(row[s.key]) || 0)))
    );
    const ticks = [0, 0.25, 0.5, 0.75, 1];
    const xAt = (i) => (data.length === 1 ? padLeft + plotW / 2 : padLeft + (i / (data.length - 1)) * plotW);
    const yAt = (v) => padTop + plotH - (Math.max(0, Number(v) || 0) / maxVal) * plotH;

    const hoveredRow = hoverIdx !== null ? data[hoverIdx] : null;

    return (
        <div className="w-100">
            <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2" style={{ minHeight: 24 }}>
                <div className="d-flex flex-wrap align-items-center gap-3 small">
                    {series.map((s) => (
                        <span key={s.key} className="d-inline-flex align-items-center gap-1.5">
                            <span style={{ width: 14, height: 3, borderRadius: 2, backgroundColor: s.color }} />
                            <span className="fw-semibold text-dark">{s.label}</span>
                        </span>
                    ))}
                </div>
                {hoveredRow && (
                    <div className="small px-2 py-1 rounded border bg-light pcm-code">
                        <strong className="text-dark me-2">{hoveredRow.label}:</strong>
                        {series.map((s, i) => (
                            <span key={s.key} className="me-2">
                                <span style={{ color: s.color }}>{s.label}</span> {fmtNum(hoveredRow[s.key], decimals)}{unit ? ` ${unit}` : ''}{i < series.length - 1 ? ' ·' : ''}
                            </span>
                        ))}
                    </div>
                )}
            </div>

            <div className="w-100 overflow-auto">
                <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', minWidth: Math.min(width, 460), height: 'auto', display: 'block' }}>
                    {ticks.map((t) => {
                        const y = padTop + plotH * (1 - t);
                        return (
                            <g key={t}>
                                <line x1={padLeft} y1={y} x2={width - padRight} y2={y} stroke="var(--pcm-line-soft)" strokeWidth="1" />
                                <text x={padLeft - 8} y={y + 4} textAnchor="end" fontSize="10" fill="var(--pcm-muted)" fontFamily="monospace">
                                    {fmtNum(maxVal * t, decimals)}
                                </text>
                            </g>
                        );
                    })}

                    {series.map((s) => {
                        const pts = data.map((row, idx) => `${xAt(idx).toFixed(1)},${yAt(row[s.key]).toFixed(1)}`).join(' ');
                        const areaPts = `${xAt(0).toFixed(1)},${(padTop + plotH).toFixed(1)} ${pts} ${xAt(data.length - 1).toFixed(1)},${(padTop + plotH).toFixed(1)}`;
                        return (
                            <g key={s.key}>
                                {s.area && <polygon points={areaPts} fill={s.color} fillOpacity="0.1" />}
                                <polyline fill="none" stroke={s.color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" points={pts} />
                                {data.map((row, idx) => (
                                    <circle
                                        key={`${s.key}-${idx}`}
                                        cx={xAt(idx)}
                                        cy={yAt(row[s.key])}
                                        r={hoverIdx === idx ? 5 : 3}
                                        fill="var(--pcm-surface)"
                                        stroke={s.color}
                                        strokeWidth="2"
                                    />
                                ))}
                            </g>
                        );
                    })}

                    {data.map((row, idx) => {
                        const cx = xAt(idx);
                        const stepW = data.length === 1 ? plotW : plotW / (data.length - 1);
                        const showLabel = data.length <= 10 || idx % Math.ceil(data.length / 8) === 0 || idx === data.length - 1;
                        return (
                            <g key={`hit-${idx}`}>
                                {hoverIdx === idx && (
                                    <line x1={cx} y1={padTop} x2={cx} y2={padTop + plotH} stroke="var(--pcm-primary-line)" strokeDasharray="3 3" strokeWidth="1" />
                                )}
                                {showLabel && (
                                    <text x={cx} y={padTop + plotH + 18} textAnchor="middle" fontSize="9.5" fill="var(--pcm-muted)" fontFamily="monospace">
                                        {row.shortLabel || row.label}
                                    </text>
                                )}
                                <rect
                                    x={cx - stepW / 2}
                                    y={padTop}
                                    width={stepW}
                                    height={plotH + padBottom}
                                    fill="transparent"
                                    style={{ cursor: 'pointer' }}
                                    onMouseEnter={() => setHoverIdx(idx)}
                                    onMouseLeave={() => setHoverIdx(null)}
                                />
                            </g>
                        );
                    })}
                </svg>
            </div>
        </div>
    );
}

/**
 * Grafik Batang Horizontal untuk ranking Area / Line Service dengan label utuh dan klik drill-down.
 */
export function PcmHorizontalBarChart({
    data = [],
    valueKey = 'value',
    maxValue = 100,
    unit = '%',
    decimals = 1,
    onRowClick = null,
    emptyText = 'Belum ada data untuk ditampilkan.',
}) {
    const [hoverIdx, setHoverIdx] = useState(null);

    if (!data || data.length === 0) {
        return <p className="pcm-cell-sub text-center py-4 mb-0">{emptyText}</p>;
    }

    return (
        <div className="d-flex flex-column gap-2">
            {data.map((row, idx) => {
                const raw = Number(row[valueKey]) || 0;
                const denom = row.max !== undefined ? Number(row.max) : maxValue;
                const pct = denom > 0 ? Math.min(100, Math.max(0, (raw / denom) * 100)) : 0;
                const color = row.color || (pct >= 80 ? 'var(--pcm-success)' : (pct >= 40 ? 'var(--pcm-primary)' : 'var(--pcm-warning)'));
                const isHovered = hoverIdx === idx;
                return (
                    <button
                        key={`${row.label}-${idx}`}
                        type="button"
                        className="w-100 text-start border rounded px-3 py-2"
                        style={{
                            background: isHovered ? 'var(--pcm-primary-soft)' : 'var(--pcm-surface)',
                            borderColor: isHovered ? 'var(--pcm-primary-line)' : 'var(--pcm-line)',
                            cursor: onRowClick ? 'pointer' : 'default',
                            transition: 'background-color 0.15s ease, border-color 0.15s ease',
                        }}
                        onMouseEnter={() => setHoverIdx(idx)}
                        onMouseLeave={() => setHoverIdx(null)}
                        onClick={() => onRowClick?.(row, idx)}
                    >
                        <div className="d-flex justify-content-between align-items-baseline gap-2 mb-1">
                            <span className="small fw-bold text-dark text-truncate" title={row.label}>
                                {row.label}
                                {row.badge && <span className="ms-2 pcm-chip pcm-chip--danger">{row.badge}</span>}
                            </span>
                            <span className="small pcm-code fw-bold text-dark text-nowrap">
                                {fmtNum(raw, decimals)}{unit}
                                {row.detail && <span className="pcm-cell-sub fw-normal ms-2">({row.detail})</span>}
                            </span>
                        </div>
                        <div className="progress" style={{ height: 8, backgroundColor: 'var(--pcm-line-soft)', borderRadius: 6 }}>
                            <div
                                className="progress-bar"
                                role="progressbar"
                                style={{ width: `${pct}%`, backgroundColor: color, borderRadius: 6 }}
                                aria-valuenow={pct}
                                aria-valuemin="0"
                                aria-valuemax="100"
                            />
                        </div>
                    </button>
                );
            })}
        </div>
    );
}

/**
 * Horizontal progress bar bersegmen untuk ringkasan cepat progres departemen.
 */
export function PcmHorizontalMeter({ label, value = 0, max = 0, color = 'var(--pcm-primary)', sub = '' }) {
    const pct = max > 0 ? Math.min(100, Math.round((value / max) * 1000) / 10) : 0;
    return (
        <div>
            <div className="d-flex justify-content-between align-items-baseline gap-2 mb-1">
                <span className="small fw-semibold text-dark">{label}</span>
                <span className="small pcm-code fw-bold text-dark">
                    {fmtNum(value)} / {fmtNum(max)} <span className="pcm-cell-sub fw-normal">({fmtNum(pct, 1)}%)</span>
                </span>
            </div>
            <div className="progress" style={{ height: 9, backgroundColor: 'var(--pcm-line-soft)', borderRadius: 6 }}>
                <div
                    className="progress-bar"
                    role="progressbar"
                    style={{ width: `${pct}%`, backgroundColor: color, borderRadius: 6 }}
                    aria-valuenow={pct}
                    aria-valuemin="0"
                    aria-valuemax="100"
                />
            </div>
            {sub && <div className="pcm-cell-sub mt-1">{sub}</div>}
        </div>
    );
}
