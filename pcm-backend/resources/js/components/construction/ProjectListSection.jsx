import React from 'react';
import { ProjectListSection as SharedProjectListSection } from '../material/ProjectListSection';

export function ProjectListSection(props) {
    return (
        <SharedProjectListSection
            {...props}
            description="Pilih satu project untuk membuka data Fabrication Shop dan Field Erection. Data joint dan progres fabrication hanya ditampilkan untuk project yang dipilih."
        />
    );
}
