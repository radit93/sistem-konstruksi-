import React from 'react';

/**
 * Preview berkas drawing (PDF atau gambar) di dalam halaman.
 * `preview`: { title, loading, error, url, type, filename }.
 * Esc ditangani pemanggil supaya urutan tutup modal bertumpuk tetap benar.
 */
export function FilePreviewModal({ preview, onClose, onDownload }) {
    if (!preview) return null;

    const isImage = (preview.type || '').startsWith('image/');

    return (
        <div
            className="modal show d-block pcm-modal"
            tabIndex="-1"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pcm-file-preview-title"
            onMouseDown={(event) => {
                if (event.target === event.currentTarget) onClose();
            }}
        >
            <div className="modal-dialog modal-dialog-centered modal-xl" style={{ maxWidth: '1140px', width: '92vw' }}>
                <div className="modal-content border-0">
                    <div className="modal-header">
                        <div>
                            <h2 className="modal-title h5 fw-bold text-dark mb-0" id="pcm-file-preview-title">
                                Preview Drawing - <span className="pcm-code text-dark">{preview.title}</span>
                            </h2>
                            {preview.filename && <span className="pcm-modal__sub">{preview.filename}</span>}
                        </div>
                        <button type="button" className="btn-close" aria-label="Tutup" onClick={onClose} />
                    </div>

                    <div className="modal-body p-0" style={{ height: 'calc(100vh - 15rem)', minHeight: '20rem' }}>
                        {preview.loading && (
                            <div className="d-flex h-100 align-items-center justify-content-center pcm-cell-sub">
                                Memuat berkas...
                            </div>
                        )}
                        {preview.error && (
                            <div className="d-flex h-100 align-items-center justify-content-center p-4">
                                <div className="alert alert-danger mb-0">{preview.error}</div>
                            </div>
                        )}
                        {preview.url && isImage && (
                            <div className="h-100 overflow-auto d-flex align-items-start justify-content-center p-3">
                                <img src={preview.url} alt={`Drawing ${preview.title}`} style={{ maxWidth: '100%' }} />
                            </div>
                        )}
                        {preview.url && !isImage && (
                            <iframe
                                src={preview.url}
                                title={`Drawing ${preview.title}`}
                                className="d-block w-100 h-100 border-0"
                            />
                        )}
                    </div>

                    <div className="modal-footer d-flex justify-content-end gap-2">
                        {preview.url && (
                            <a
                                className="btn btn-outline-primary btn-sm px-3 py-1.5 fw-bold"
                                href={preview.url}
                                target="_blank"
                                rel="noopener noreferrer"
                            >
                                Buka di Tab Baru
                            </a>
                        )}
                        <button
                            type="button"
                            className="btn btn-primary btn-sm fw-bold px-3 py-1.5"
                            style={{ backgroundColor: '#1e40af', borderColor: '#1d4ed8' }}
                            onClick={onDownload}
                            disabled={!preview.url}
                        >
                            Unduh
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
