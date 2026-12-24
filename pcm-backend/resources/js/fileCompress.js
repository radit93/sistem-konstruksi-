/**
 * Kompresi gambar ringan di browser sebelum dikirim ke server (JPG/PNG/WebP),
 * supaya unggahan lebih cepat sekaligus tetap dikompres ulang di server (termasuk PDF).
 */

const COMPRESSIBLE_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MIN_COMPRESS_BYTES = 150 * 1024;
const MAX_IMAGE_DIM = 1920;

const loadImage = (file) => new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
    };
    img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Image decode failed'));
    };
    img.src = url;
});

export async function compressImageFile(file) {
    if (
        typeof File === 'undefined'
        || !(file instanceof File)
        || !COMPRESSIBLE_IMAGE_TYPES.has(file.type)
        || file.size < MIN_COMPRESS_BYTES
        || typeof document === 'undefined'
    ) {
        return file;
    }

    try {
        const img = await loadImage(file);
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) return file;

        const longest = Math.max(w, h);
        const scale = longest > MAX_IMAGE_DIM ? MAX_IMAGE_DIM / longest : 1;
        const targetW = Math.max(1, Math.round(w * scale));
        const targetH = Math.max(1, Math.round(h * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return file;

        ctx.drawImage(img, 0, 0, targetW, targetH);

        const quality = file.type === 'image/png' ? undefined : 0.8;
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, file.type, quality));
        if (!blob || blob.size <= 0 || blob.size >= file.size) {
            return file;
        }

        return new File([blob], file.name, {
            type: file.type,
            lastModified: file.lastModified || Date.now(),
        });
    } catch {
        return file;
    }
}

export async function compressFormDataFiles(formData) {
    if (typeof FormData === 'undefined' || !(formData instanceof FormData)) {
        return formData;
    }

    const entries = Array.from(formData.entries());
    const hasCompressible = entries.some(
        ([, val]) => typeof File !== 'undefined' && val instanceof File && COMPRESSIBLE_IMAGE_TYPES.has(val.type) && val.size >= MIN_COMPRESS_BYTES
    );
    if (!hasCompressible) return formData;

    const next = new FormData();
    for (const [key, val] of entries) {
        if (typeof File !== 'undefined' && val instanceof File && COMPRESSIBLE_IMAGE_TYPES.has(val.type)) {
            next.append(key, await compressImageFile(val));
        } else {
            next.append(key, val);
        }
    }
    return next;
}
