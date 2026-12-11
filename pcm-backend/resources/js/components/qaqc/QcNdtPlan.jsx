import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../api';
import { PcmSelect } from '../SearchSelect';

/*
 * Rencana NDT (D-8 b): persen RT/UT/PT per line dan sampel per welder.
 * Semua angka dan aturan berasal dari /api/qc/ndt-plan (NdtSamplingService).
 */

const PERCENT_OPTIONS = [100, 20, 10, 5, 0];

const percentLabel = (value) => (Number(value) === 0
    ? '0% (visual saja)'
    : Number(value) === 100 ? '100% (semua joint)' : `${value}% acak per welder`);

function lotStatus(lot) {
    if (lot.welded === 0) return ['pcm-chip--neutral', 'Belum ada las'];
    if (lot.accepted) return ['pcm-chip--success', 'Lot diterima'];
    if (lot.shortfall > 0) return ['pcm-chip--warning', `Kurang ${lot.shortfall} sampel`];
    if (lot.failed > 0) return ['pcm-chip--danger', `${lot.failed} sampel repair`];
    return ['pcm-chip--primary', `Menunggu ${lot.pending} hasil NDT`];
}

/**
 * @param {{ projectId: string, canEdit: boolean, onChanged?: () => void }} props
 */
export function QcNdtPlan({ projectId, canEdit, onChanged }) {
    const [plan, setPlan] = useState([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');
    const [drafts, setDrafts] = useState({});
    const [busyLine, setBusyLine] = useState(null);

    const load = useCallback(async () => {
        if (!projectId) return;
        setLoading(true);
        setError('');
        try {
            setPlan(await api.get(`/qc/ndt-plan?project_id=${encodeURIComponent(projectId)}`));
            setDrafts({});
        } catch (err) {
            setError(err.message || 'Gagal memuat rencana NDT.');
        } finally {
            setLoading(false);
        }
    }, [projectId]);

    useEffect(() => {
        setPlan([]);
        setMessage('');
        load();
    }, [load]);

    const lineKey = (line) => line.line_no ?? '';

    const run = async (line, action) => {
        setBusyLine(lineKey(line));
        setError('');
        setMessage('');
        try {
            const result = await action();
            if (Array.isArray(result)) setPlan(result);
            else if (result?.plan) setPlan(result.plan);
            setDrafts((d) => {
                const next = { ...d };
                delete next[lineKey(line)];
                return next;
            });
            if (onChanged) onChanged();
            return result;
        } catch (err) {
            setError(err.message || 'Gagal menyimpan rencana NDT.');
            return null;
        } finally {
            setBusyLine(null);
        }
    };

    const saveExtent = (line) => run(line, () => api.put('/qc/ndt-extents', {
        project_id: projectId,
        line_no: line.line_no,
        percent: Number(drafts[lineKey(line)]),
    })).then((result) => {
        if (result) setMessage(`Persen NDT line ${line.line_no || '(tanpa line)'} disimpan.`);
    });

    const autoSelect = (line) => run(line, () => api.post('/qc/ndt-samples', {
        project_id: projectId,
        line_no: line.line_no,
    })).then((result) => {
        if (result) {
            setMessage(result.selected > 0
                ? `${result.selected} joint dipilih sebagai sampel NDT pada line ${line.line_no || '(tanpa line)'}.`
                : 'Semua lot sudah memenuhi target sampel. Tidak ada joint baru yang dipilih.');
        }
    });

    if (!projectId) {
        return (
            <div className="pcm-card p-4 text-center text-muted">
                <p className="mb-1 fw-bold text-dark">Pilih project dulu</p>
                <small>Rencana NDT diatur per line di dalam satu project.</small>
            </div>
        );
    }

    return (
        <div>
            <div className="bg-white border rounded p-3 mb-3 small text-muted">
                Persen NDT mengikuti spec proyek (contoh ASME B31.3 Normal Fluid Service: minimal 5% acak, mewakili setiap welder).
                Satu lot = joint pada satu line yang dilas satu welder. Joint yang bukan sampel ikut lolos setelah semua sampel lot-nya lolos NDT.
                Bila sampel FAIL, sistem otomatis menambah 2 sampel penalti dari welder yang sama, lalu 2 lagi, lalu seluruh lot.
                Line yang belum diatur dianggap 100%.
            </div>

            {error && <div className="alert alert-danger py-2 small" role="alert">{error}</div>}
            {message && <div className="alert alert-success py-2 small" role="status">{message}</div>}

            {loading && plan.length === 0 && (
                <div className="pcm-card p-4 text-center text-muted small">Memuat rencana NDT...</div>
            )}

            {!loading && plan.length === 0 && !error && (
                <div className="pcm-card p-4 text-center text-muted">
                    <p className="mb-1 fw-bold text-dark">Belum ada joint las</p>
                    <small>Rencana NDT muncul setelah welding map membuat joint di project ini.</small>
                </div>
            )}

            {plan.map((line) => {
                const key = lineKey(line);
                const draft = drafts[key];
                const current = draft ?? String(line.percent);
                const changed = draft !== undefined && Number(draft) !== Number(line.percent);
                const options = PERCENT_OPTIONS.includes(Number(line.percent))
                    ? PERCENT_OPTIONS
                    : [...PERCENT_OPTIONS, Number(line.percent)].sort((a, b) => b - a);
                const shortfall = line.lots.reduce((sum, lot) => sum + lot.shortfall, 0);
                const busy = busyLine === key;

                return (
                    <div key={key || '-'} className="pcm-card mb-3">
                        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2 border-bottom">
                            <div className="min-w-0">
                                <span className="pcm-code fw-bolder me-2" style={{ color: 'var(--pcm-primary)' }}>
                                    {line.line_no || '(tanpa line)'}
                                </span>
                                <span className="small text-muted">
                                    {line.joints} joint las &bull; {line.welded} sudah dilas
                                    {line.is_default && ' • belum diatur (default 100%)'}
                                </span>
                            </div>
                            <div className="d-flex flex-wrap align-items-center gap-2">
                                {canEdit ? (
                                    <>
                                        <PcmSelect
                                            value={current}
                                            ariaLabel={`Persen NDT line ${line.line_no || ''}`}
                                            menuAlign="right"
                                            onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value }))}
                                        >
                                            {options.map((p) => (
                                                <option key={p} value={String(p)}>{percentLabel(p)}</option>
                                            ))}
                                        </PcmSelect>
                                        <button
                                            type="button"
                                            className="btn btn-outline-secondary btn-sm fw-bold"
                                            disabled={!changed || busy}
                                            onClick={() => saveExtent(line)}
                                        >
                                            Simpan persen
                                        </button>
                                        {line.percent < 100 && line.percent > 0 && (
                                            <button
                                                type="button"
                                                className="btn btn-primary btn-sm fw-bold"
                                                disabled={shortfall === 0 || busy || changed}
                                                title={shortfall === 0
                                                    ? 'Semua lot sudah memenuhi target sampel'
                                                    : 'Pilih sampel acak yang tersebar merata per welder'}
                                                onClick={() => autoSelect(line)}
                                            >
                                                {busy ? 'Memproses...' : `Pilih sampel otomatis${shortfall > 0 ? ` (${shortfall})` : ''}`}
                                            </button>
                                        )}
                                    </>
                                ) : (
                                    <span className="pcm-chip pcm-chip--neutral">{percentLabel(line.percent)}</span>
                                )}
                            </div>
                        </div>

                        {line.lots.length === 0 ? (
                            <div className="px-3 py-3 small text-muted">Belum ada joint yang dilas pada line ini.</div>
                        ) : (
                            <div className="table-responsive">
                                <table className="table align-middle pcm-table mb-0">
                                    <thead>
                                        <tr>
                                            <th scope="col" style={{ minWidth: '140px' }}><span className="pcm-th-title">Welder (lot)</span></th>
                                            <th scope="col" className="text-center"><span className="pcm-th-title">Dilas</span></th>
                                            <th scope="col" className="text-center"><span className="pcm-th-title">Target</span></th>
                                            <th scope="col" className="text-center"><span className="pcm-th-title">Sampel</span></th>
                                            <th scope="col" className="text-center"><span className="pcm-th-title">Lolos</span></th>
                                            <th scope="col" className="text-center"><span className="pcm-th-title">Repair</span></th>
                                            <th scope="col" className="text-center"><span className="pcm-th-title">Menunggu</span></th>
                                            <th scope="col" className="text-center" style={{ minWidth: '150px' }}><span className="pcm-th-title">Status Lot</span></th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {line.lots.map((lot) => {
                                            const [chip, label] = lotStatus(lot);
                                            return (
                                                <tr key={lot.welder || '-'}>
                                                    <td className="pcm-code fw-bold" style={{ color: 'var(--pcm-ink)' }}>{lot.welder || '(tanpa welder)'}</td>
                                                    <td className="text-center pcm-code">{lot.welded}</td>
                                                    <td className="text-center pcm-code">{lot.target}</td>
                                                    <td className="text-center pcm-code">{lot.sampled}</td>
                                                    <td className="text-center pcm-code">{lot.passed}</td>
                                                    <td className="text-center pcm-code">{lot.failed}</td>
                                                    <td className="text-center pcm-code">{lot.pending}</td>
                                                    <td className="text-center"><span className={`pcm-chip ${chip}`}>{label}</span></td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                );
            })}
        </div>
    );
}
