import React from 'react';

/**
 * Tanda PCM Piping: siku pipa dengan garis las dan flange berbaut di kedua ujung.
 * Garis luar memakai warna `color`, rongga pipa memakai `hollow`
 * (samakan dengan warna latar supaya pipa terlihat berongga).
 */
export function PipingMark({ size = 36, color = '#ffffff', hollow = '#1e40af', className = '' }) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 40 40"
            className={className}
            aria-hidden="true"
            focusable="false"
        >
            {/* Spool pipa: siku 90 derajat, garis las di sambungan, flange berbaut. */}
            <path d="M7 15 H19 A10 10 0 0 1 29 25 V33" fill="none" stroke={color} strokeWidth="10" />
            <path d="M7 11.5 H19 A13.5 13.5 0 0 1 32.5 25 V33" fill="none" stroke={hollow} strokeOpacity="0.35" strokeWidth="1.6" />
            <path d="M18.5 10 V20 M24 24.5 H34" stroke={hollow} strokeWidth="1.4" />
            <rect x="2" y="7" width="5" height="16" rx="1.2" fill={color} />
            <rect x="21" y="33" width="16" height="5" rx="1.2" fill={color} />
            <circle cx="4.5" cy="9.6" r="1" fill={hollow} />
            <circle cx="4.5" cy="20.4" r="1" fill={hollow} />
            <circle cx="23.6" cy="35.5" r="1" fill={hollow} />
            <circle cx="34.4" cy="35.5" r="1" fill={hollow} />
        </svg>
    );
}

/** Logo lengkap untuk sidebar: tanda pipa dan tulisan "Piping". */
export function PipingLogo({ color = '#ffffff', hollow = '#1e40af' }) {
    return (
        <span className="pcm-brand" style={{ color }}>
            <PipingMark color={color} hollow={hollow} />
            <span className="pcm-brand__text">Piping</span>
        </span>
    );
}
