/**
 * Unduh CSV lewat Blob. Data URI terpotong pada karakter "#", yang lazim muncul
 * di rating flange seperti 150#.
 */
const escapeCell = (value) => {
    let text = String(value ?? '');
    // Teks yang diawali karakter rumus tidak boleh dieksekusi Excel.
    if (/^[=+\-@]/.test(text) && Number.isNaN(Number(text))) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
};

/**
 * @param {string} filename
 * @param {Array<Array<unknown>>} rows baris termasuk header
 */
export function downloadCsv(filename, rows) {
    const content = rows.map((row) => row.map(escapeCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['﻿', content], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
