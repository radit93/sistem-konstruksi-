/**
 * Nomor drawing boleh sama dalam satu project bila sheet-nya berbeda, jadi joint
 * dicocokkan ke drawing lewat joint.drawing_id. Joint lama tanpa drawing_id
 * dicocokkan lewat nomor drawing, hanya bila nomor itu dipakai satu sheet saja
 * (aturan sama dengan server: CrudController::whereJointOfDrawing).
 */

const normalNo = (value) => String(value || '').trim().toLowerCase();

/** "Sheet 1 of 5" ditulis ringkas "1 of 5". */
export const sheetShort = (sheet) => String(sheet || '').replace(/^\s*sheet\s*/i, '').trim();

/** Label drawing untuk pilihan dan judul: "2026-M-2836 · Sheet 2 of 2". */
export const drawingLabel = (drawing) => {
    if (!drawing) return '';
    const sheet = sheetShort(drawing.sheet);
    return sheet ? `${drawing.drawing_no} · Sheet ${sheet}` : String(drawing.drawing_no || '');
};

/**
 * Pencari drawing milik joint.
 *
 * @param {object[]} drawings
 * @returns {(joint: object) => object|null}
 */
export function jointDrawingResolver(drawings) {
    const byId = new Map();
    const byProjectNo = new Map();
    const byNo = new Map();
    (drawings || []).forEach((drawing) => {
        byId.set(String(drawing.id), drawing);
        const no = normalNo(drawing.drawing_no);
        const projectKey = `${drawing.project_id || ''}|${no}`;
        byProjectNo.set(projectKey, [...(byProjectNo.get(projectKey) || []), drawing]);
        byNo.set(no, [...(byNo.get(no) || []), drawing]);
    });

    return (joint) => {
        if (!joint) return null;
        if (joint.drawing_id) return byId.get(String(joint.drawing_id)) || null;
        const no = normalNo(joint.drawing_no);
        if (!no) return null;
        const candidates = joint.project_id ? byProjectNo.get(`${joint.project_id}|${no}`) : byNo.get(no);
        return candidates && candidates.length === 1 ? candidates[0] : null;
    };
}
